import "reflect-metadata";

import {
  ConsoleLogger,
  Controller,
  Get,
  Header,
  Inject,
  Injectable,
  Module,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { DynamicModule, OnApplicationShutdown } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";

import { CollectionController } from "./admin/collection.js";
import { IntakeController } from "./admin/intake.js";
import {
  AcceptInvitationController,
  OperatorInvitationsController,
} from "./admin/invitations.js";
import { OverviewController } from "./admin/overview.js";
import { AccountController, UserAdminController } from "./accounts.js";
import {
  CatalogAdminController,
  CatalogPublicController,
  OwnedArtistController,
} from "./catalog.js";
import { chartControllers } from "./charts/index.js";
import { API_CONTEXT, type ApiContext } from "./context.js";
import { configureApiTransport } from "./transport.js";

type ApiDependencies = {
  checkDatabase: () => Promise<boolean>;
  closeDatabase?: () => Promise<void>;
  readinessTimeoutMs?: number;
  context?: ApiContext;
};

const apiDependencies = Symbol("apiDependencies");

@Injectable()
class DatabaseHealth implements OnApplicationShutdown {
  private pendingCheck: Promise<boolean> | undefined;

  constructor(
    @Inject(apiDependencies) private readonly dependencies: ApiDependencies,
  ) {}

  async isReady(): Promise<boolean> {
    this.pendingCheck ??= Promise.resolve()
      .then(() => this.dependencies.checkDatabase())
      .catch(() => false)
      .finally(() => {
        this.pendingCheck = undefined;
      });

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<false>((resolve) => {
        timer = setTimeout(
          () => resolve(false),
          this.dependencies.readinessTimeoutMs ?? 1_500,
        );
      });
      return await Promise.race([this.pendingCheck, deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.dependencies.closeDatabase?.();
  }
}

@Controller("health")
class HealthController {
  constructor(
    @Inject(DatabaseHealth) private readonly databaseHealth: DatabaseHealth,
  ) {}

  @Get("live")
  @Header("Cache-Control", "no-store")
  live() {
    return { status: "ok" };
  }

  @Get("ready")
  @Header("Cache-Control", "no-store")
  async ready() {
    if (!(await this.databaseHealth.isReady())) {
      throw new ServiceUnavailableException({ status: "unavailable" });
    }
    return { status: "ok" };
  }
}

@Module({})
class ApiModule {
  static register(dependencies: ApiDependencies): DynamicModule {
    return {
      module: ApiModule,
      controllers: dependencies.context
        ? [
            HealthController,
            AccountController,
            UserAdminController,
            OperatorInvitationsController,
            AcceptInvitationController,
            OverviewController,
            IntakeController,
            CollectionController,
            CatalogPublicController,
            CatalogAdminController,
            OwnedArtistController,
            ...chartControllers,
          ]
        : [HealthController],
      providers: [
        DatabaseHealth,
        { provide: apiDependencies, useValue: dependencies },
        ...(dependencies.context
          ? [{ provide: API_CONTEXT, useValue: dependencies.context }]
          : []),
      ],
    };
  }
}

export async function createApi(
  dependencies: ApiDependencies,
  logger: ConsoleLogger | false = new ConsoleLogger({ json: true }),
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    ApiModule.register(dependencies),
    new FastifyAdapter({ logger: false, bodyLimit: 65_536, trustProxy: false }),
    { abortOnError: false, logger },
  );
  if (dependencies.context) configureApiTransport(app, dependencies.context);
  return app;
}
