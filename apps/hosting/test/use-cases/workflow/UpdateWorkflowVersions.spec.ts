// The use-case's module graph reaches @henglosio/shared, whose CJS build pulls uuid (ESM-only).
let uuidCount = 0;
jest.mock('uuid', () => ({ v4: () => `00000000-0000-4000-8000-${String(++uuidCount).padStart(12, '0')}` }));

import { CreateWorkflow, type IComponentSchema, type IWorkflowRuntime } from '@henglosio/workflow';
import { UpdateWorkflowUseCase } from '@/application/use-cases/workflow/UpdateWorkflow.use-case';
import { AccountPackage } from '@/domain/entities/AccountPackage';
import { Package } from '@/domain/entities/Package';
import { Workflow } from '@/domain/entities/Workflow';

const action = (displayName: string) => ({ displayName, description: '', script: 'x.py', configurations: [] });
const led = (version: string, actions: string[], platform = '^1.0.0') =>
	new Package(null, 'Led', '@henglosio/led', version, 'Ada', '', 'component', { displayName: 'Led', description: version, actions: actions.map(action) } as IComponentSchema, '', platform);

describe('UpdateWorkflowUseCase — package versions', () => {

	const setup = (versions: Package[]) => {
		const entry = new AccountPackage('led-entry', 'u1', '@henglosio/led', '', 'component', null);
		const data: IWorkflowRuntime = new CreateWorkflow().execute('wf', '', { name: 'esp32', description: '', pins: [] } as never, 'board-entry', '1.0.0');
		const workflow = new Workflow('w1', 'u1', data, 'board-link', '1.0.0', [], new Date(), new Date());

		const packageVersions = {
			get: jest.fn(async (_entry: unknown, v: string) => {
				const found = versions.find(pkg => pkg.version === v);
				if (!found) throw new Error(`no ${v}`);
				return found;
			}),
			newestFor: jest.fn(async () => versions[0]),
			worksWith: (pkg: Package, platform: string) => pkg.platform === '^1.0.0' && platform.startsWith('1.'),
		};
		const useCase = new UpdateWorkflowUseCase(
			{ getAllByUser: () => [] } as never,
			{} as never,
			{ snapshot: () => null } as never,
			{ findById: async () => ({ id: 'u1' }) } as never,
			{ findById: async () => workflow, update: jest.fn() } as never,
			{ findById: async (id: string) => (id === entry.id ? entry : null) } as never,
			{} as never,
			{ capture: jest.fn() } as never,
			{ packagesOf: async () => [] } as never,
			packageVersions as never,
		);
		const patch = (op: object) => useCase.execute('u1', 'w1', { patch: [{ path: '', ...op }] } as never).then(() => workflow.data);
		return { patch, packageVersions };
	};

	it('adds a component at the newest version that works — a second one of that package at the version it already has', async () => {
		const { patch, packageVersions } = setup([led('1.2.0', ['Write']), led('1.0.0', ['Write'])]);

		let data = await patch({ op: 'add:component', packageId: 'led-entry' });
		expect(data.components.map(c => c.version)).toEqual(['1.2.0']);

		packageVersions.newestFor.mockClear();
		data = await patch({ op: 'add:component', packageId: 'led-entry', version: '1.0.0' });
		expect(data.components.map(c => c.version)).toEqual(['1.2.0', '1.2.0']);
		expect(packageVersions.newestFor).not.toHaveBeenCalled();
	});

	it('moves a package to another version — and refuses one that doesn\'t build against the platform', async () => {
		const { patch } = setup([led('1.0.0', ['Write']), led('1.1.0', ['Write', 'Fade']), led('2.0.0', ['Write'], '^2.0.0')]);

		await patch({ op: 'add:component', packageId: 'led-entry', version: '1.0.0' });
		const data = await patch({ op: 'change:version', packageId: 'led-entry', version: '1.1.0' });
		expect(data.components.map(c => [c.version, c.base.description])).toEqual([['1.1.0', '1.1.0']]);

		await expect(patch({ op: 'change:version', packageId: 'led-entry', version: '2.0.0' })).rejects.toMatchObject({ id: 'incompatible_platform_version' });
	});

});
