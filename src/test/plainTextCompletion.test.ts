/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClientCapabilities, getLanguageService, InsertTextFormat, JSONSchema, Range, TextDocument } from '../jsonLanguageService.js';
import { JSONCompletionItem, JSONWorkerContribution } from '../jsonContributions.js';

async function complete(markedText: string, schema?: JSONSchema, snippetSupport?: boolean, contributions?: JSONWorkerContribution[]) {
	const clientCapabilities: ClientCapabilities = {
		textDocument: { completion: { completionItem: { snippetSupport } } }
	};
	const service = getLanguageService({ clientCapabilities, contributions });
	if (schema) {
		service.configure({
			schemas: [{ uri: 'test://schema', fileMatch: ['*.json'], schema }]
		});
	}
	const offset = markedText.indexOf('|');
	const text = markedText.replace('|', '');
	const document = TextDocument.create('test://test/document.json', 'json', 0, text);
	const list = await service.doComplete(document, document.positionAt(offset), service.parseJSONDocument(document));
	assert.ok(list);
	return { service, items: list.items };
}

test('text-only clients receive literal schema suggestions with their replacement range', async () => {
	const { service, items } = await complete('{"item": "old|"}', {
		properties: { item: {
			enum: [false, 'café'],
			const: 12,
			default: 'ready',
			examples: [null],
		} }
	}, false);
	const range = Range.create(0, 9, 0, 14);
	for (const literal of ['false', '"café"', '12', '"ready"', 'null']) {
		const item = items.find(item => item.label === literal);
		assert.ok(item, literal);
		assert.equal(item.insertTextFormat, InsertTextFormat.PlainText);
		assert.equal(item.insertText, literal);
		assert.deepEqual(item.textEdit, { range, newText: literal });
		assert.deepEqual(await service.doResolve(structuredClone(item)), item);
	}
});

test('text-only clients receive inferred values and schema literals with separators', async () => {
	const { items } = await complete('[true, |', undefined, false);
	const inferred = items.find(item => item.label === 'false');
	assert.ok(inferred);
	assert.equal(inferred.insertTextFormat, InsertTextFormat.PlainText);
	assert.deepEqual(inferred.textEdit, { range: Range.create(0, 7, 0, 7), newText: 'false' });

	const { items: schemaItems } = await complete('{"enabled": | "next": 1}', {
		properties: { enabled: { type: 'boolean' } }
	}, false);
	const positive = schemaItems.find(item => item.label === 'true');
	assert.ok(positive);
	assert.equal(positive.insertTextFormat, InsertTextFormat.PlainText);
	assert.equal(positive.insertText, 'true,');
	assert.deepEqual(positive.textEdit, { range: Range.create(0, 12, 0, 12), newText: 'true,' });
});

test('text-only clients retain snippets and snippet-escaped literals in their original format', async () => {
	const schema: JSONSchema = {
		enum: ['$name', 'C:\\tmp', '}', []],
		defaultSnippets: [
			{ label: 'Placeholder', bodyText: '${1:true}' },
			{ label: 'Variable', bodyText: '"${TM_FILENAME}"' },
			{ label: 'Choice', bodyText: '"${1|on,off|}"' },
		]
	};
	const { items: explicitFalse } = await complete('|', schema, false);
	const { items: explicitTrue } = await complete('|', schema, true);
	assert.equal(explicitFalse.length, 7);
	assert.deepEqual(explicitFalse, explicitTrue);
	assert.ok(explicitFalse.every(item => item.insertTextFormat === InsertTextFormat.Snippet));
});

test('omitting snippet support preserves the format used by snippet-capable clients', async () => {
	const schema: JSONSchema = { enum: [false, 'ok'] };
	const { items: omitted } = await complete('|', schema);
	const { items: supported } = await complete('|', schema, true);
	assert.equal(omitted.length, 2);
	assert.deepEqual(omitted, supported);
	assert.ok(omitted.every(item => item.insertTextFormat === InsertTextFormat.Snippet));
});

test('changing the format for one client leaves a shared contribution available to other clients', async () => {
	const shared: JSONCompletionItem = { label: '"shared"', insertText: '"shared"', insertTextFormat: InsertTextFormat.Snippet };
	const contributions: JSONWorkerContribution[] = [{
		async getInfoContribution() { return []; },
		async collectPropertyCompletions() {},
		async collectValueCompletions() {},
		async collectDefaultCompletions(_uri, collector) {
			collector.add(shared);
			shared.documentation = await Promise.resolve('Shared value');
		},
	}];
	const { items } = await complete('|', undefined, false, contributions);
	const plain = items.find(item => item.label === shared.label);
	assert.ok(plain);
	assert.equal(plain.insertTextFormat, InsertTextFormat.PlainText);
	assert.equal(plain.documentation, 'Shared value');

	const { items: snippets } = await complete(' |', undefined, true, contributions);
	const { items: omitted } = await complete('  |', undefined, undefined, contributions);
	assert.equal(snippets.find(item => item.label === shared.label)?.insertTextFormat, InsertTextFormat.Snippet);
	assert.equal(omitted.find(item => item.label === shared.label)?.insertTextFormat, InsertTextFormat.Snippet);
	assert.equal(shared.insertTextFormat, InsertTextFormat.Snippet);
	assert.deepEqual(plain.textEdit, { range: Range.create(0, 0, 0, 0), newText: '"shared"' });
});

test('contributions can refine the replacement edit before their promise resolves', async () => {
	const range = Range.create(0, 0, 0, 2);
	const contributions: JSONWorkerContribution[] = [{
		async getInfoContribution() { return []; },
		async collectPropertyCompletions() {},
		async collectValueCompletions() {},
		async collectDefaultCompletions(_uri, collector) {
			const item: JSONCompletionItem = { label: 'flag', insertText: 'true', insertTextFormat: InsertTextFormat.Snippet };
			collector.add(item);
			assert.deepEqual(item.textEdit, { range: Range.create(0, 2, 0, 2), newText: 'true' });
			item.textEdit = await Promise.resolve({ range, newText: '${1:true}' });
		},
	}];
	for (const support of [false, true, undefined]) {
		const { items } = await complete('  |', undefined, support, contributions);
		const flag = items.find(item => item.label === 'flag');
		assert.ok(flag);
		assert.deepEqual(flag.textEdit, { range, newText: '${1:true}' });
		assert.equal(flag.insertTextFormat, InsertTextFormat.Snippet);
	}
});
