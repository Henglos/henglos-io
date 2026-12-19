import type { AddPackageIn, AddPackageOut, DeletePackageOut, ListPackageVersionsOut, PackageListItem, ListPackagesQuery, RegistryPackageOut } from "@henglosio/shared";
import type { PackageSchema } from "@shared/types/package.types";
import { http } from "@shared/lib/http";

export const uploadPackage = async (provider: string, file: File): Promise<string> => {
	const form = new FormData();
	form.append("file", file);
	const { data } = await http.post<{ id: string }>(`/packages/${provider}`, form);
	return data.id;
};

/** Adds a package to the library, by name — each workflow picks its version. */
export const addPackage = async (name: string, registry?: string, token?: string): Promise<string> => {
	const body: AddPackageIn = { name, registry, token };
	const { data } = await http.post<AddPackageOut>("/packages", body);
	return data.id;
};

/** A package on the registry, by name — its versions newest first, which is "latest", whether the library has it. */
export const describeRegistryPackage = async (name: string, registry?: string): Promise<RegistryPackageOut> => {
	const { data } = await http.get<RegistryPackageOut>("/packages/registry", { params: { name, registry } });
	return data;
};

export const listPackages = async (filters?: ListPackagesQuery): Promise<PackageListItem[]> => {
	const { data } = await http.get<{ packages: PackageListItem[] }>("/packages", { params: filters });
	return data.packages;
};

export const getPackage = async (packageId: string): Promise<PackageListItem> => {
	const { data } = await http.get<PackageListItem>(`/packages/${packageId}`);
	return data;
};

/** A version's schema ("latest" when none is given). */
export const getPackageSchema = async (packageId: string, version?: string): Promise<PackageSchema> => {
	const { data } = await http.get<PackageSchema>(`/packages/${packageId}/schema`, { params: { version } });
	return data;
};

/** Every version of a library package, newest first — and the one to pick for `platform`. */
export const listPackageVersions = async (packageId: string, platform?: string): Promise<ListPackageVersionsOut> => {
	const { data } = await http.get<ListPackageVersionsOut>(`/packages/${packageId}/versions`, { params: { platform } });
	return data;
};

/** Removes a package from the library — a board's workflows are left without one. */
export const deletePackage = async (packageId: string): Promise<DeletePackageOut> => {
	const { data } = await http.delete<DeletePackageOut>(`/packages/${packageId}`);
	return data;
};
