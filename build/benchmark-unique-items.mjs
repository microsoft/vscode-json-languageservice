/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { getLanguageService, TextDocument } from '../lib/esm/jsonLanguageService.js';

const service = getLanguageService({});
const schema = { type: 'array', uniqueItems: true };
const results = [];

for (const size of [2000, 8000, 16000]) {
	for (const duplicate of [false, true]) {
		const values = Array.from({ length: size }, (_, index) => `entry-${index}`);
		if (duplicate) {
			values.push(values[values.length - 1]);
		}
		const document = TextDocument.create('file:///benchmark.json', 'json', 1, JSON.stringify(values));
		const parsed = service.parseJSONDocument(document);
		const times = [];
		for (let run = 0; run < 7; run++) {
			const start = performance.now();
			const diagnostics = await service.doValidation(document, parsed, undefined, schema);
			const elapsed = performance.now() - start;
			assert.equal(diagnostics.length, duplicate ? 1 : 0);
			if (duplicate) {
				assert.equal(diagnostics[0].message, 'Array has duplicate items.');
			}
			if (run >= 2) {
				times.push(elapsed);
			}
		}
		times.sort((one, other) => one - other);
		results.push({ size, duplicate, medianMs: Number(times[2].toFixed(3)) });
	}
}

console.log(JSON.stringify({ platform: process.platform, node: process.version, results }, undefined, 2));
