import { EnvSchema, corsOrigins } from '@/config/env.schema';

describe('HIO_CORS_ORIGIN', () => {
	it('reads each address as its origin: a trailing /, a path or quotes are dropped', () => {
		expect(corsOrigins('https://hio.example.com/, "https://a.example.com" ,http://localhost:5173/x')).toEqual([
			'https://hio.example.com',
			'https://a.example.com',
			'http://localhost:5173',
		]);
	});

	it.each([
		['*', true],
		['https://hio.example.com/', true],
		['hio.example.com', false],
		['ftp://hio.example.com', false],
	])('%s is %s', (value, valid) => {
		expect(EnvSchema.shape.HIO_CORS_ORIGIN.safeParse(value).success).toBe(valid);
	});
});
