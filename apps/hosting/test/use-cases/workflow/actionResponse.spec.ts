// The workflow package's uuid ships as ESM only, which jest doesn't load — not needed here.
jest.mock('uuid', () => ({ v4: () => '00000000-0000-4000-8000-000000000000' }));

import { generateId, type IActionRuntime } from '@henglosio/workflow';
import { readValues } from '@/application/use-cases/tasks/workflow/actionResponse';

// A value too big for the board's answer comes as its size, in the
// "response/omitted" entry (PacketCodec.build_response, hio-system).
describe('readValues', () => {

	const action = {
		kind: 'action',
		base: { displayName: 'Read JSON', description: '', outputSchema: [{ name: 'count', type: 'integer' }, { name: 'items', type: { list: 'string' } }] },
		configurations: [],
	} as unknown as IActionRuntime;

	const omittedEntry = (...values: [number, number][]) => {
		const entry = new Uint8Array(values.length * 6);
		const view = new DataView(entry.buffer);
		values.forEach(([id, size], index) => {
			view.setUint16(index * 6, id, true);
			view.setUint32(index * 6 + 2, size, true);
		});
		return entry;
	};

	it('shows a value left out as its size, never as data to write back', () => {
		const configs = new Map<number, Uint8Array>([
			[generateId('count'), new Uint8Array([3, 0, 0, 0])],
			[generateId('response/omitted'), omittedEntry([generateId('items'), 70_000])],
		]);

		const values = readValues(action, { commandId: 2, id: 0, configs });

		expect(values.map(value => value.name)).toEqual(['count', 'items']);
		expect(values[0]).toMatchObject({ value: 3 });
		expect(values[1]).toMatchObject({ omitted: 70_000, bytes: [], type: 'list of string' });
		expect(values[1]!.value).toContain('68.4 KB');
	});

	it('has no omitted values when everything fit', () => {
		const values = readValues(action, { commandId: 2, id: 0, configs: new Map([[generateId('count'), new Uint8Array([1, 0, 0, 0])]]) });
		expect(values).toHaveLength(1);
		expect(values[0]!.omitted).toBeUndefined();
	});

});
