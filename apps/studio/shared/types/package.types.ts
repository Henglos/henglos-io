import type { IBoardSchema, IComponentSchema } from "@henglosio/workflow";
import type { GetPackageSchemaOut } from "@henglosio/shared";

/** A package of the library picked at one of its versions. */
export type BasePackage = {

	/** The library entry's id. */
	id: string;
	name: string;
	version: string;

}

export type PackageSchema = Omit<GetPackageSchemaOut, "schema"> & {
	schema: IComponentSchema | IBoardSchema;
};
