import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:tls";
import { promisify } from "node:util";
import { test } from "node:test";
import { readSmtpConfiguration } from "../dist/identity-mail.js";

const command = promisify(execFile);

test("mail configuration requires a complete hostname-verified TLS relay", () => {
  assert.equal(
    readSmtpConfiguration({ AUTH_SMTP_HOST: "", AUTH_SMTP_FROM: "" }),
    undefined,
  );
  assert.throws(() =>
    readSmtpConfiguration({ AUTH_SMTP_HOST: "smtp.example.test" }),
  );
  assert.throws(() =>
    readSmtpConfiguration({
      AUTH_SMTP_HOST: "smtp.example.test",
      AUTH_SMTP_FROM: "charts@example.test",
      AUTH_SMTP_USER: "relay",
    }),
  );
  assert.throws(() =>
    readSmtpConfiguration({
      AUTH_SMTP_HOST: "smtp.example.test",
      AUTH_SMTP_FROM: "charts@example.test",
      AUTH_SMTP_SECURITY: "plain",
    }),
  );
  assert.deepEqual(
    readSmtpConfiguration({
      AUTH_SMTP_HOST: "smtp.example.test",
      AUTH_SMTP_FROM: "charts@example.test",
      AUTH_SMTP_SECURITY: "starttls",
    }),
    {
      host: "smtp.example.test",
      from: "charts@example.test",
      port: 587,
      secure: false,
    },
  );
});

test(
  "send a fictional reset message to an isolated TLS relay and reject an untrusted certificate",
  { timeout: 20_000 },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "endercharts-mail-"));
    const keyPath = join(directory, "relay.key");
    const certPath = join(directory, "relay.crt");
    let relay;
    const acceptedMessages = [];
    try {
      await command(
        "openssl",
        [
          "req",
          "-x509",
          "-nodes",
          "-newkey",
          "rsa:2048",
          "-keyout",
          keyPath,
          "-out",
          certPath,
          "-subj",
          "/CN=localhost",
          "-days",
          "1",
        ],
        { timeout: 8_000 },
      );
      relay = createServer(
        {
          key: await readFile(keyPath),
          cert: await readFile(certPath),
          minVersion: "TLSv1.2",
        },
        (socket) => {
          socket.setTimeout(4_000, () => socket.destroy());
          socket.setEncoding("utf8");
          socket.write("220 localhost ESMTP fixture\r\n");
          let buffer = "";
          let readingMessage = false;
          let message = "";
          socket.on("data", (chunk) => {
            buffer += chunk;
            const lines = buffer.split("\r\n");
            buffer = lines.pop();
            for (const line of lines) {
              if (readingMessage) {
                if (line === ".") {
                  readingMessage = false;
                  acceptedMessages.push(message);
                  socket.write("250 accepted\r\n");
                } else message += `${line}\r\n`;
              } else if (line.startsWith("EHLO ") || line.startsWith("HELO "))
                socket.write("250 localhost\r\n");
              else if (
                line.startsWith("MAIL FROM:") ||
                line.startsWith("RCPT TO:")
              )
                socket.write("250 ok\r\n");
              else if (line === "DATA") {
                readingMessage = true;
                message = "";
                socket.write("354 go ahead\r\n");
              } else if (line === "QUIT") socket.end("221 bye\r\n");
              else socket.end("500 unsupported fixture command\r\n");
            }
          });
        },
      );
      await new Promise((resolve, reject) => {
        relay.once("error", reject);
        relay.listen(0, "127.0.0.1", resolve);
      });
      const moduleUrl = new URL("../dist/identity-mail.js", import.meta.url)
        .href;
      const send = `import {createIdentityMail} from ${JSON.stringify(moduleUrl)};
      const mail = createIdentityMail(process.env, {origin:"https://identity.example.test",fixtures:true});
      await mail({type:"reset-password", email:"operator@example.test",
        url:"https://identity.example.test/admin/reset-password#token=mail-fixture"});`;
      const env = {
        ...process.env,
        AUTH_SMTP_HOST: "localhost",
        AUTH_SMTP_PORT: String(relay.address().port),
        AUTH_SMTP_FROM: "charts@example.test",
        AUTH_SMTP_SECURITY: "implicit",
        AUTH_SMTP_USER: "",
        AUTH_SMTP_PASSWORD: "",
      };
      const plainTrust = { ...env };
      delete plainTrust.NODE_EXTRA_CA_CERTS;
      await assert.rejects(
        command(process.execPath, ["--input-type=module", "-e", send], {
          env: plainTrust,
          timeout: 5_000,
        }),
        /self.signed certificate|unable to verify/i,
      );
      assert.equal(acceptedMessages.length, 0);
      await command(process.execPath, ["--input-type=module", "-e", send], {
        env: { ...env, NODE_EXTRA_CA_CERTS: certPath },
        timeout: 8_000,
      });
      assert.equal(acceptedMessages.length, 1);
      assert.match(
        acceptedMessages[0],
        /Subject: Reset your EnderCharts password/,
      );
      assert.match(acceptedMessages[0], /#token=mail-fixture/);
    } finally {
      if (relay?.listening)
        await new Promise((resolve) => relay.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  },
);
