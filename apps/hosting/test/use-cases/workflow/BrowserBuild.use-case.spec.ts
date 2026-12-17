// @henglosio/shared's CJS build pulls uuid (ESM-only), which jest can't load — see actionResponse.spec.ts.
jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));
// The program's frames: what buildRecordProgram makes of the workflow — faked, two frames or none.
const recordProgram = jest.fn();
jest.mock('@henglosio/shared', () => ({ ...jest.requireActual('@henglosio/shared'), buildRecordProgram: (data: unknown) => recordProgram(data) }));
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { BrowserBuildUseCase } from '@/application/use-cases/workflow/BrowserBuild.use-case';
// BaseError resets the prototype (its subclasses aren't instanceof themselves): errors are told apart by id.
import type { GetWorkflowUseCase } from '@/application/use-cases/workflow/GetWorkflow.use-case';
import type { PlatformService } from '@/application/services/Platform.service';
import type { WorkflowCollabService } from '@/application/services/WorkflowCollab.service';
import type { BuildBoardInstall } from '@/application/use-cases/tasks/BuildBoardInstall';

// A one-file npm tarball: package/manifest.yaml.
function tgz(manifest: string): Buffer {
	const body = Buffer.from(manifest);
	const header = Buffer.alloc(512);
	header.write('package/manifest.yaml', 0);
	header.write('0000644\0', 100);
	header.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
	header.write('0', 156);
	return gzipSync(Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512), Buffer.alloc(1024)]));
}

const MANIFEST = [
	'kind: platform',
	'name: HenglosIO',
	'schemaVersion: 1',
	'version: 3.1.0',
	'runtime:',
	'  packages: [hio, henglosio]',
	'  files: [main.py, boot.py]',
].join('\n');

const IMAGE = Buffer.from('a MicroPython image');
const SHA = createHash('sha256').update(IMAGE).digest('hex');
const URL_ = 'https://micropython.org/resources/firmware/RPI_PICO-20260824-v1.29.0.uf2';

describe('BrowserBuildUseCase', () => {
	const fetchMock = jest.fn();
	const realFetch = global.fetch;

	const make = (browser: unknown) => {
		const workflow = { platform: '^3.0.0', data: { board: { base: { browser } } } };
		const getWorkflow = { execute: jest.fn().mockResolvedValue({ workflow, boardMissing: false }) };
		const platformService = { fetch: jest.fn().mockResolvedValue(tgz(MANIFEST)) };
		const collab = { persistNow: jest.fn().mockResolvedValue(undefined) };
		const boardInstall = {
			execute: jest.fn().mockResolvedValue({
				components: [{ name: '@henglosio/component-gpio', version: '1.0.0', module: 'gpio', actions: [{ module: 'write', script: 'src/write.py' }] }],
				files: [{ path: '/secrets/c1.json', sha256: 'abc', data: new TextEncoder().encode('{"k":"v"}') }],
				settings: {},
				options: {},
			}),
			sources: jest.fn().mockResolvedValue({ '@henglosio/component-gpio@1.0.0': { 'src/write.py': 'print(1)\n' } }),
		};
		const useCase = new BrowserBuildUseCase(
			getWorkflow as unknown as GetWorkflowUseCase,
			platformService as unknown as PlatformService,
			collab as unknown as WorkflowCollabService,
			boardInstall as unknown as BuildBoardInstall,
		);
		return { useCase, getWorkflow, platformService, collab, boardInstall };
	};

	beforeEach(() => {
		fetchMock.mockReset();
		global.fetch = fetchMock as unknown as typeof fetch;
	});
	afterAll(() => {
		global.fetch = realFetch;
	});

	it("reads the workflow's platform runtime from its package, once per version", async () => {
		const { useCase, getWorkflow, platformService } = make(undefined);

		await expect(useCase.runtime('user', 'wf')).resolves.toEqual({ version: '3.1.0', packages: ['hio', 'henglosio'], files: ['main.py', 'boot.py'] });
		await useCase.runtime('user', 'wf');

		expect(getWorkflow.execute).toHaveBeenCalledWith('user', 'wf');
		expect(platformService.fetch).toHaveBeenCalledTimes(1);
		expect(platformService.fetch).toHaveBeenCalledWith('^3.0.0');
	});

	it('a board without `browser` has no browser firmware', async () => {
		const { useCase } = make(undefined);
		await expect(useCase.firmware('user', 'wf')).rejects.toMatchObject({ id: 'board_not_for_browser' });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("downloads the board's firmware once, checked against its sha256", async () => {
		const { useCase } = make({ micropython: '1.29.0', firmware: { url: URL_, sha256: SHA }, flash: { tool: 'uf2' } });
		fetchMock.mockImplementation(async () => new Response(IMAGE));

		const first = await useCase.firmware('user', 'wf');
		const second = await useCase.firmware('user', 'wf');

		expect(first).toEqual({ data: IMAGE, name: 'RPI_PICO-20260824-v1.29.0.uf2' });
		expect(second.data).toEqual(IMAGE);
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("an image that isn't what its sha256 says is refused — and tried again next time", async () => {
		const { useCase } = make({ micropython: '1.29.0', firmware: { url: URL_, sha256: SHA }, flash: { tool: 'uf2' } });
		fetchMock.mockImplementation(async () => new Response('something else'));

		await expect(useCase.firmware('user', 'wf')).rejects.toMatchObject({ id: 'browser_firmware_unavailable' });
		await expect(useCase.firmware('user', 'wf')).rejects.toMatchObject({ id: 'browser_firmware_unavailable' });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("record: the live doc flushed, then the program's frames, the install and the sources — bytes as base64", async () => {
		const { useCase, getWorkflow, collab, boardInstall } = make(undefined);
		recordProgram.mockReturnValue([new Uint8Array([2, 1, 3]), new Uint8Array([2, 9, 3])]);

		const out = await useCase.record('user', 'wf');

		expect(getWorkflow.execute).toHaveBeenNthCalledWith(1, 'user', 'wf');
		expect(collab.persistNow).toHaveBeenCalledWith('wf');
		expect(collab.persistNow.mock.invocationCallOrder[0]).toBeLessThan(getWorkflow.execute.mock.invocationCallOrder[1]!);
		expect(boardInstall.execute).toHaveBeenCalledWith('user', 'wf', expect.anything());
		expect(out.frames).toEqual(['AgED', 'AgkD']);
		expect(out.install.files).toEqual([{ path: '/secrets/c1.json', sha256: 'abc', data: Buffer.from('{"k":"v"}').toString('base64') }]);
		expect(out.install.components[0]).toMatchObject({ module: 'gpio' });
		expect(out.sources).toEqual({ '@henglosio/component-gpio@1.0.0': { 'src/write.py': 'print(1)\n' } });
	});

	it('record: a workflow with nothing to run is refused before anything is installed', async () => {
		const { useCase, boardInstall } = make(undefined);
		recordProgram.mockReturnValue([]);
		await expect(useCase.record('user', 'wf')).rejects.toMatchObject({ id: expect.any(String) });
		expect(boardInstall.execute).not.toHaveBeenCalled();
	});

	it('an HTTP error is reported as unavailable', async () => {
		const { useCase } = make({ micropython: '1.29.0', firmware: { url: URL_, sha256: SHA }, flash: { tool: 'uf2' } });
		fetchMock.mockImplementation(async () => new Response('gone', { status: 404 }));
		await expect(useCase.firmware('user', 'wf')).rejects.toMatchObject({ id: 'browser_firmware_unavailable' });
	});
});
