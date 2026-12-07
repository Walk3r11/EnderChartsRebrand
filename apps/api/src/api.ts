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
import {
  ArtworkAdminController,
  ArtworkPublicController,
  registerArtworkUpload,
} from "./artwork/routes.js";
import { ARTWORK_SERVICE, ArtworkService } from "./artwork/service.js";
import { chartControllers } from "./charts/index.js";
import { API_CONTEXT, type ApiContext } from "./context.js";
import { registerHttpMetrics } from "./metrics.js";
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
  static register(
    dependencies: ApiDependencies,
    artwork?: ArtworkService,
  ): DynamicModule {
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
            ArtworkAdminController,
            ArtworkPublicController,
            CatalogPublicController,
            CatalogAdminController,
            OwnedArtistController,
            ...chartControllers,
          ]
        : [HealthController],
      providers: [
        DatabaseHealth,
        { provide: apiDependencies, useValue: dependencies },
        ...(artwork ? [{ provide: ARTWORK_SERVICE, useValue: artwork }] : []),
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
  const artwork = dependencies.context
    ? new ArtworkService(dependencies.context)
    : undefined;
  const app = await NestFactory.create<NestFastifyApplication>(
    ApiModule.register(dependencies, artwork),
    new FastifyAdapter({
      logger: false,
      bodyLimit: 65_536,
      trustProxy: false,
      connectionTimeout: 20_000,
      requestTimeout: 30_000,
    }),
    { abortOnError: false, logger },
  );
  registerHttpMetrics(app.getHttpAdapter().getInstance(), {
    logFailures: logger !== false,
    ...(artwork ? { artworkRoot: artwork.settings.root } : {}),
  });
  if (dependencies.context && artwork) {
    configureApiTransport(app, dependencies.context);
    registerArtworkUpload(app.getHttpAdapter().getInstance(), artwork);
  }
  return app;
}
