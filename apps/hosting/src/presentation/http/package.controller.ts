import {
	Controller,
	Delete,
	Get,
	Param,
	Post,
	Query,
	Body,
	UseGuards,
} from '@nestjs/common';
import { ZodValidationPipe } from '@/infrastructure/http/pipes/ZodValidation.pipe';

import { AuthUser } from '@/infrastructure/http/decorators/AuthUser.decorator';
import { AuthGuard } from '@/infrastructure/http/guards/Auth.guard';
import { MinimalUser } from '@/domain/entities/AuthUser';

import { AddPackageUseCase } from '@/application/use-cases/package/AddPackage.use-case';
import { DeletePackageUseCase } from '@/application/use-cases/package/DeletePackage.use-case';
import { ListPackagesUseCase } from '@/application/use-cases/package/ListPackages.use-case';
import { GetPackageUseCase } from '@/application/use-cases/package/GetPackage.use-case';
import { ListPackageVersionsUseCase } from '@/application/use-cases/package/ListPackageVersions.use-case';
import { DescribeRegistryPackageUseCase } from '@/application/use-cases/package/DescribeRegistryPackage.use-case';
import {
	RegistryPackageQuerySchema,
	type RegistryPackageQuery,
	type RegistryPackageOut,
	AddPackageInSchema,
	type AddPackageIn,
	type AddPackageOut,
	ListPackagesQuerySchema,
	type ListPackagesQuery,
	type ListPackagesOut,
	ListPackageVersionsQuerySchema,
	type ListPackageVersionsQuery,
	type ListPackageVersionsOut,
	GetPackageSchemaQuerySchema,
	type GetPackageSchemaQuery,
	type GetPackageSchemaOut,
	type GetPackageOut,
	type DeletePackageOut,
} from '@henglosio/shared';

/** /io/api/v1/packages — the user's library of boards and components. Every route needs a user. */
@Controller({ version: '1' })
@UseGuards(AuthGuard)
export class PackageController {
	constructor(
		private readonly addPackageUseCase: AddPackageUseCase,
		private readonly deletePackageUseCase: DeletePackageUseCase,
		private readonly listPackagesUseCase: ListPackagesUseCase,
		private readonly getPackageUseCase: GetPackageUseCase,
		private readonly listPackageVersionsUseCase: ListPackageVersionsUseCase,
		private readonly describeRegistryPackageUseCase: DescribeRegistryPackageUseCase,
	) {}

	/** POST /packages — adds a package to the library, by name (`name`, `registry?`, `token?`). */
	@Post('packages')
	async addPackage(
		@AuthUser() user: MinimalUser,
		@Body(new ZodValidationPipe(AddPackageInSchema)) body: AddPackageIn,
	): Promise<AddPackageOut> {
		const pkg = await this.addPackageUseCase.execute(
			user.userId,
			body.name,
			body.registry,
			body.token,
		);
		return { id: pkg.id! };
	}

	/** GET /packages?q=&type= — the library, one entry per package. */
	@Get('packages')
	async listPackages(
		@AuthUser() user: MinimalUser,
		@Query(new ZodValidationPipe(ListPackagesQuerySchema))
		query: ListPackagesQuery,
	): Promise<ListPackagesOut> {
		const packages = await this.listPackagesUseCase.execute(user.userId, {
			q: query.q,
			type: query.type,
		});
		return { packages };
	}

	/**
	 * GET /packages/registry?name= — a package on the registry by name, before
	 * it's installed: its versions, newest first.
	 */
	// Declared before packages/:id, which would otherwise take "registry" as an id.
	@Get('packages/registry')
	async describeRegistryPackage(
		@AuthUser() user: MinimalUser,
		@Query(new ZodValidationPipe(RegistryPackageQuerySchema)) query: RegistryPackageQuery,
	): Promise<RegistryPackageOut> {
		return this.describeRegistryPackageUseCase.execute(user.userId, query.name, query.registry, query.token);
	}

	/**
	 * GET /packages/:id/versions?platform= — every version its registry has of a
	 * library package, newest first, and the one to pick for that platform.
	 */
	@Get('packages/:id/versions')
	async listPackageVersions(
		@AuthUser() user: MinimalUser,
		@Param('id') id: string,
		@Query(new ZodValidationPipe(ListPackageVersionsQuerySchema)) query: ListPackageVersionsQuery,
	): Promise<ListPackageVersionsOut> {
		return this.listPackageVersionsUseCase.execute(user.userId, id, query.platform);
	}

	/** GET /packages/:id/schema?version= — a version's board or component schema ("latest" by default). */
	@Get('packages/:id/schema')
	async getPackageSchema(
		@AuthUser() user: MinimalUser,
		@Param('id') id: string,
		@Query(new ZodValidationPipe(GetPackageSchemaQuerySchema)) query: GetPackageSchemaQuery,
	): Promise<GetPackageSchemaOut> {
		const { entry, pkg } = await this.getPackageUseCase.version(user.userId, id, query.version);
		return { id: entry.id!, type: pkg.type, schema: pkg.schema };
	}

	/** GET /packages/:id — a package of the library. */
	@Get('packages/:id')
	async getPackage(
		@AuthUser() user: MinimalUser,
		@Param('id') id: string,
	): Promise<GetPackageOut> {
		const entry = await this.getPackageUseCase.execute(user.userId, id);
		return this.listPackagesUseCase.describe(entry);
	}

	/** DELETE /packages/:id — removes it from the library; answers the workflows left without a board. */
	@Delete('packages/:id')
	async deletePackage(
		@AuthUser() user: MinimalUser,
		@Param('id') id: string,
	): Promise<DeletePackageOut> {
		const { detached } = await this.deletePackageUseCase.execute(user.userId, id);
		return { status: 'ok', detached };
	}
}
