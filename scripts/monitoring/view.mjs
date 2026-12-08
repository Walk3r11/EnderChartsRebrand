function text(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
}

const whole = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const oneDigit = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});

function bytes(value) {
  if (value == null) return "Unavailable";
  if (value >= 1024 ** 3) return `${oneDigit.format(value / 1024 ** 3)} GiB`;
  return `${oneDigit.format(value / 1024 ** 2)} MiB`;
}

function serviceState(ready) {
  if (ready === null) return ["unknown", "Awaiting probe"];
  return ready ? ["healthy", "Healthy"] : ["unavailable", "Unavailable"];
}

function signal(label, value, detail) {
  return `<div class="signal"><dt>${text(label)}</dt><dd>${text(value)}<small>${text(detail)}</small></dd></div>`;
}

export function dashboard(status) {
  const intervals = status.api?.interval;
  const queue = status.worker?.queue;
  const ready = Object.values(status.services).filter(
    (value) => value === true,
  ).length;
  const alerts = status.alerts;
  const probeValue =
    status.availability.sampled === null
      ? "Awaiting probe"
      : percent.format(status.availability.sampled);
  const table = [
    ["Public web", "HTTP liveness", status.services.web],
    ["API and PostgreSQL", "Database readiness", status.services.api],
    ["Worker and Redis", "Queue readiness", status.services.worker],
  ]
    .map(([label, probe, state]) => {
      const [kind, message] = serviceState(state);
      return `<tr><th scope="row">${label}</th><td>${probe}</td><td><span class="state ${kind}">${message}</span></td></tr>`;
    })
    .join("");
  const notices = alerts.length
    ? `<ul class="alerts">${alerts
        .map(
          ({ label, severity }) =>
            `<li><strong>${text(severity)}</strong><span>${text(label)}</span></li>`,
        )
        .join("")}</ul>`
    : `<p class="quiet">${status.current ? "No active alerts." : "Coverage begins with the first sample."}</p>`;
  const last = status.sampledAt
    ? `<time datetime="${text(status.sampledAt)}">${text(status.sampledAt.replace("T", " ").replace(/\.\d+Z$/, " UTC"))}</time>`
    : "Awaiting first sample";
  const p95 =
    intervals?.p95Ms == null
      ? "Unavailable"
      : `${intervals.p95Overflow ? ">" : "≤ "}${whole.format(intervals.p95Ms)} ms`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Operations · EnderCharts</title>
<style>
:root{color-scheme:dark;--background:#111217;--panel:#1a1b22;--line:#343640;--primary:#f7f5ef;--muted:#b6b8c5;--accent:#f4c778;--healthy:#a8e8bc;--warning:#ffc2ac}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--background);color:var(--primary);font-family:system-ui,sans-serif;line-height:1.55}
.wrap{width:min(1120px,100% - 3rem);margin-inline:auto}
.masthead{border-bottom:1px solid var(--line);background:#15161d}
.masthead .wrap{display:flex;align-items:center;justify-content:space-between;gap:1rem;min-height:4.5rem}
.wordmark{font-size:.875rem;letter-spacing:.13em;text-transform:uppercase;font-weight:720;color:var(--accent)}
.skip{position:absolute;inset:auto auto auto 1rem;transform:translateY(-200%);background:var(--accent);color:#171717;padding:.4rem .8rem}
.skip:focus{transform:translateY(0);top:1rem}
a{color:var(--accent);text-underline-offset:.2em}
:focus-visible{outline:2px solid var(--accent);outline-offset:.25rem}
main{padding-block:3rem 4rem}
.title{display:flex;align-items:end;justify-content:space-between;gap:1.5rem;flex-wrap:wrap;margin-bottom:2rem}
h1,h2,p{margin:0}
h1{font-family:Georgia,serif;font-size:clamp(2.4rem,5vw,4.2rem);font-weight:500;line-height:1;letter-spacing:-.05em}
h2{font-size:1.125rem;font-weight:650;line-height:1.3}
.caption{font-size:.875rem;color:var(--muted);margin-top:.65rem}
.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1rem;margin-bottom:1rem}
.panel,.card{border:1px solid var(--line);border-radius:.7rem;background:var(--panel);padding:1.25rem}
.card .metric{display:block;color:var(--primary);font-size:2rem;font-weight:680;line-height:1.2;margin:.35rem 0}
.label,dt{font-weight:600;color:var(--muted);font-size:.875rem}
.detail{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:1rem}
table{width:100%;border-collapse:collapse;font-size:.875rem;margin-top:.85rem}
th,td{text-align:start;vertical-align:top;padding:.7rem .45rem;border-bottom:1px solid var(--line)}
thead th{font-weight:600;color:var(--muted)}
tbody th{font-weight:600}
tbody tr:last-child>*{border-bottom:0}
.state{font-size:.875rem;font-weight:650}
.healthy{color:var(--healthy)}.unavailable{color:var(--warning)}.unknown{color:var(--muted)}
.quiet{margin-top:.85rem;color:var(--muted)}
dl{margin:.65rem 0 0}.signal{padding:.75rem 0;border-bottom:1px solid var(--line)}
.signal:last-child{border-bottom:none;padding-bottom:0}
dd{margin:0;font-weight:650}
dd small{color:var(--muted);font-weight:400;display:block}
.alerts{display:grid;gap:.45rem;padding:0;list-style:none;margin:.9rem 0 0}
.alerts li{display:flex;align-items:baseline;gap:.65rem;border-left:3px solid var(--warning);padding:.35rem .65rem;background:#25212a}
.alerts strong{color:var(--warning);font-size:.8rem;text-transform:capitalize}
@media(max-width:720px){.detail{grid-template-columns:1fr}}
@media(max-width:520px){.wrap{width:calc(100% - 1.5rem)}main{padding-block:2rem}.cards{grid-template-columns:1fr}.card .metric{font-size:1.55rem}.panel,.card{padding:1rem}th,td{padding-inline:.2rem}}
</style>
</head>
<body>
<a class="skip" href="#content">Skip to operations</a>
<header class="masthead"><div class="wrap"><span class="wordmark">EnderCharts</span><a href="/status.json">Status JSON</a></div></header>
<main class="wrap" id="content">
<div class="title"><div><h1>Operations</h1><p class="caption">Private service checks and alert status</p></div><div><a href="/">Refresh now</a><p class="caption">Last sample · ${last}</p></div></div>
<div class="cards">
<section class="card" aria-labelledby="readiness"><h2 class="label" id="readiness">Service readiness</h2><span class="metric">${status.current ? `${ready} / 3` : "Awaiting probe"}</span><p class="caption">Web, API and worker</p></section>
<section class="card" aria-labelledby="uptime"><h2 class="label" id="uptime">Sampled availability</h2><span class="metric">${text(probeValue)}</span><p class="caption">${status.availability.probes} samples · past ${status.windowMinutes} minutes</p></section>
<section class="card" aria-labelledby="active"><h2 class="label" id="active">Active alerts</h2><span class="metric">${alerts.length}</span><p class="caption">Checks every ${status.intervalSeconds} seconds</p></section>
</div>
<div class="detail">
<section class="panel" aria-labelledby="services"><h2 id="services">Services</h2><table aria-label="Service health"><thead><tr><th scope="col">Service</th><th scope="col">Probe</th><th scope="col">State</th></tr></thead><tbody>${table}</tbody></table></section>
<section class="panel" aria-labelledby="alerts"><h2 id="alerts">Alerts</h2>${notices}</section>
<section class="panel" aria-labelledby="activity"><h2 id="activity">API activity</h2><dl>
${signal("Requests", intervals ? whole.format(intervals.requests) : "Unavailable", "Since the previous sample")}
${signal("p95 latency bucket", p95, `Objective · ≤ ${status.api?.p95TargetMs ?? 250} ms`)}
${signal("Server failure rate", intervals?.errorRate == null ? "Unavailable" : percent.format(intervals.errorRate), "HTTP 5xx responses")}
</dl></section>
<section class="panel" aria-labelledby="persistence"><h2 id="persistence">Queue and storage</h2><dl>
${signal("Collection queue", queue ? `${queue.waiting} waiting · ${queue.active} active · ${queue.delayed} delayed` : "Unavailable", status.worker?.collectionEnabled ? "Current BullMQ backlog" : "Collection worker metrics inactive")}
${signal("Artwork filesystem", bytes(status.api?.artworkFreeBytes), "Available bytes on the artwork filesystem")}
${signal("Last verified backup", status.backup.ageHours === null ? "Awaiting receipt" : `${oneDigit.format(status.backup.ageHours)} h old`, status.backup.required ? `Maximum age · ${status.backup.maxHours} hours` : "Freshness alert disabled")}
</dl></section>
</div>
</main>
</body>
</html>`;
}
