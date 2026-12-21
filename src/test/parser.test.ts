/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'assert';
import { suite, test } from 'node:test';
import { getNodePath, getNodeValue, JSONDocument } from '../parser/jsonParser.js';
import { TextDocument, Range, ErrorCode, ASTNode, ObjectASTNode, getLanguageService, JSONSchema, SchemaDraft } from '../jsonLanguageService.js';
import { DiagnosticSeverity } from 'vscode-languageserver-types';

suite('JSON Parser', () => {

	function isValid(json: string): void {
		const { jsonDoc } = toDocument(json);
		assert.equal(jsonDoc.syntaxErrors.length, 0);
	}

	function isInvalid(json: string, ...expectedErrors: ErrorCode[]): void {
		const { jsonDoc } = toDocument(json);
		if (expectedErrors.length === 0) {
			assert.ok(jsonDoc.syntaxErrors.length > 0, json);
		} else {
			assert.deepEqual(jsonDoc.syntaxErrors.map(e => e.code), expectedErrors, json);
		}
		// these should be caught by the parser, not the last-ditch guard
		assert.notEqual(jsonDoc.syntaxErrors[0].message, 'Invalid JSON', json);
	}

	function toDocument(text: string): { textDoc: TextDocument, jsonDoc: JSONDocument } {
		const textDoc = TextDocument.create('foo://bar/file.json', 'json', 0, text);

		const ls = getLanguageService({});
		const jsonDoc = ls.parseJSONDocument(textDoc) as JSONDocument;
		return { textDoc, jsonDoc };
	}

	function toRange(text: string, offset: number, length: number) {
		const textDoc = TextDocument.create('foo://bar/file.json', 'json', 0, text);
		return Range.create(textDoc.positionAt(offset), textDoc.positionAt(offset + length));
	}

	function validate(text: string, schema: JSONSchema) {
		const { textDoc, jsonDoc } = toDocument(text);
		return validate2(jsonDoc, textDoc, schema);
	}

	function validate2(jsonDoc: JSONDocument, textDoc: TextDocument, schema: JSONSchema, draft = SchemaDraft.v7) {
		return jsonDoc.validate(textDoc, schema, undefined, draft);
	}

	function getMessageText(message: unknown): string {
		if (typeof message === 'string') {
			return message;
		}
		if (message && typeof message === 'object' && 'value' in message && typeof (message as { value: unknown }).value === 'string') {
			return (message as { value: string }).value;
		}
		return String(message);
	}

	function assertInMessage(message: unknown, expected: string, assertionMessage?: string): void {
		assert.ok(getMessageText(message).includes(expected), assertionMessage);
	}

	function assertObject(node: ASTNode, expectedProperties: string[]) {
		assert.equal(node.type, 'object');
		assert.equal((<ObjectASTNode>node).properties.length, expectedProperties.length);
		const keyList = (<ObjectASTNode>node).properties.map(p => p.keyNode.value);
		assert.deepEqual(keyList, expectedProperties);
	}

	test('Invalid body', function () {
		const { jsonDoc } = toDocument('*');
		assert.equal(jsonDoc.syntaxErrors.length, 1);

		isInvalid('{}[]');
	});

	test('Trailing Whitespace', function () {
		isValid('{}\n\n');
	});

	test('No content', function () {
		isValid('');
		isValid('   ');
		isValid('\n\n');
		isValid('/*hello*/  ');
	});

	test('Objects', function () {
		isValid('{}');
		isValid('{"key": "value"}');
		isValid('{"key1": true, "key2": 3, "key3": [null], "key4": { "nested": {}}}');
		isValid('{"constructor": true }');

		isInvalid('{');
		isInvalid('{3:3}');
		isInvalid('{\'key\': 3}');
		isInvalid('{"key" 3}', ErrorCode.ColonExpected);
		isInvalid('{"key":3 "key2": 4}', ErrorCode.CommaExpected);
		isInvalid('{"key":42, }', ErrorCode.TrailingComma);
		isInvalid('{"key:42', ErrorCode.UnexpectedEndOfString, ErrorCode.ColonExpected);
	});

	test('Arrays', function () {
		isValid('[]');
		isValid('[1, 2]');
		isValid('[1, "string", false, {}, [null]]');

		isInvalid('[');
		isInvalid('[,]', ErrorCode.ValueExpected);
		isInvalid('[1 2]', ErrorCode.CommaExpected);
		isInvalid('[true false]', ErrorCode.CommaExpected);
		isInvalid('[1, ]', ErrorCode.TrailingComma);
		isInvalid('[[]', ErrorCode.CommaOrCloseBacketExpected);
		isInvalid('["something"');
		isInvalid('[magic]');
	});

	test('Strings', function () {
		isValid('["string"]');
		isValid('["\\"\\\\\\/\\b\\f\\n\\r\\t\\u1234\\u12AB"]');
		isValid('["\\\\"]');

		isInvalid('["');
		isInvalid('["]');
		isInvalid('["\\z"]');
		isInvalid('["\\u"]');
		isInvalid('["\\u123"]');
		isInvalid('["\\u123Z"]');
		isInvalid('[\'string\']');
		isInvalid('"\tabc"', ErrorCode.InvalidCharacter);
	});

	test('Numbers', function () {
		isValid('[0, -1, 186.1, 0.123, -1.583e+4, 1.583E-4, 5e8]');

		isInvalid('[+1]');
		isInvalid('[01]');
		isInvalid('[1.]');
		isInvalid('[1.1+3]');
		isInvalid('[1.4e]');
		isInvalid('[-A]');
	});

	test('Comments', function () {
		isValid('/*d*/ { } /*e*/');
		isInvalid('/*d { }');

		// comments in JSON keys
		isValid('{ "//": "comment1", "//": "comment2" }');
		isInvalid('{ "regularKey": "value1", "regularKey": "value2" }', ErrorCode.DuplicateKey, ErrorCode.DuplicateKey);
	});

	test('Simple AST', function () {
		{
			const { jsonDoc } = toDocument('{}');

			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const node = jsonDoc.getNodeFromOffset(1)!;

			assert.equal(node.type, 'object');
			assert.deepEqual(getNodePath(node), []);

			assert.strictEqual(jsonDoc.getNodeFromOffset(2), undefined);
		}
		{
			const { jsonDoc } = toDocument('[null]');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const node = jsonDoc.getNodeFromOffset(2)!;

			assert.equal(node.type, 'null');
			assert.deepEqual(getNodePath(node), [0]);
		}
		{
			const { jsonDoc } = toDocument('{"a":true}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			let node = jsonDoc.getNodeFromOffset(3);

			assert.equal(node!.type, 'string');
			assert.deepEqual(getNodePath(node!), ['a']);

			node = jsonDoc.getNodeFromOffset(4);

			assert.equal(node!.type, 'property');

			node = jsonDoc.getNodeFromOffset(0);

			assert.equal(node!.type, 'object');

			node = jsonDoc.getNodeFromOffset(10);

			assert.equal(node, undefined);

			node = jsonDoc.getNodeFromOffset(5);

			assert.equal(node!.type, 'boolean');
			assert.deepEqual(getNodePath(node!), ['a']);
		}
	});

	test('Nested AST', function () {

		const content = '{\n\t"key" : {\n\t"key2": 42\n\t}\n}';
		const { jsonDoc } = toDocument(content);

		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		let node = jsonDoc.getNodeFromOffset(content.indexOf('key2') + 2);
		let location = getNodePath(node!);

		assert.deepEqual(location, ['key', 'key2']);

		node = jsonDoc.getNodeFromOffset(content.indexOf('42') + 1);
		location = getNodePath(node!);

		assert.deepEqual(location, ['key', 'key2']);
	});

	test('Nested AST in Array', function () {

		const { jsonDoc } = toDocument('{"key":[{"key2":42}]}');

		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		const node = jsonDoc.getNodeFromOffset(17);
		const location = getNodePath(node!);

		assert.deepEqual(location, ['key', 0, 'key2']);

	});

	test('Multiline', function () {
		{
			const content = '{\n\t\n}';
			const { jsonDoc } = toDocument(content);

			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const node = jsonDoc.getNodeFromOffset(content.indexOf('\t') + 1);

			assert.notEqual(node, null);
		}
		{
			const content = '{\n"first":true\n\n}';
			const { jsonDoc } = toDocument(content);

			let node = jsonDoc.getNodeFromOffset(content.length - 2);
			assert.equal(node!.type, 'object');

			node = jsonDoc.getNodeFromOffset(content.length - 4);
			assert.equal(node!.type, 'boolean');
		}
	});

	test('Expand errors to entire tokens', function () {

		const content = '{\n"key":32,\nerror\n}';
		const { jsonDoc } = toDocument(content);
		assert.equal(jsonDoc.syntaxErrors.length, 2);
		assert.deepEqual(jsonDoc.syntaxErrors[0].range, toRange(content, content.indexOf('error'), 5));
	});

	test('Errors at the end of the file', function () {

		const content = '{\n"key":32\n ';
		const { jsonDoc } = toDocument(content);
		assert.equal(jsonDoc.syntaxErrors.length, 1);
		assert.deepEqual(jsonDoc.syntaxErrors[0].range, toRange(content, 9, 1));
	});

	test('Getting keys out of an object', function () {

		const content = '{\n"key":32,\n\n"key2":45}';
		const { jsonDoc } = toDocument(content);
		assert.equal(jsonDoc.syntaxErrors.length, 0);
		const node = jsonDoc.getNodeFromOffset(content.indexOf('32,\n') + 4);
		assertObject(node!, ['key', 'key2']);
	});

	test('Missing colon', function () {

		const content = '{\n"key":32,\n"key2"\n"key3": 4 }';
		const { jsonDoc } = toDocument(content);
		assert.equal(jsonDoc.syntaxErrors.length, 1);
		assert.equal(jsonDoc.syntaxErrors[0].code, ErrorCode.ColonExpected);

		const root = jsonDoc.root;
		assertObject(root!, ['key', 'key2', 'key3']);
	});

	test('Missing comma', function () {

		const content = '{\n"key":32,\n"key2": 1 \n"key3": 4 }';
		const { jsonDoc } = toDocument(content);
		assert.equal(jsonDoc.syntaxErrors.length, 1);
		assert.equal(jsonDoc.syntaxErrors[0].code, ErrorCode.CommaExpected);
		assertObject(jsonDoc.root!, ['key', 'key2', 'key3']);
	});

	test('Validate integer type', function () {
		const schema: JSONSchema = { type: 'integer' };
		const assertIntegerValidation = (text: string, draft: SchemaDraft, expectedProblems: number) => {
			const { textDoc, jsonDoc } = toDocument(text);
			assert.strictEqual(validate2(jsonDoc, textDoc, schema, draft)!.length, expectedProblems, `${text} (draft ${draft})`);
		};

		for (const draft of [SchemaDraft.v4, SchemaDraft.v6, SchemaDraft.v7, SchemaDraft.v2019_09, SchemaDraft.v2020_12]) {
			assertIntegerValidation('42', draft, 0);
			assertIntegerValidation('-1', draft, 0);
			assertIntegerValidation('1e2', draft, 0);
			assertIntegerValidation('1e400', draft, 0);
			assertIntegerValidation('1.5', draft, 1);
			assertIntegerValidation('1e-1', draft, 1);
			assertIntegerValidation('25E-1', draft, 1);
		}

		// A number with a zero fractional part is an integer since draft-06
		assertIntegerValidation('1.0', SchemaDraft.v4, 1);
		assertIntegerValidation('1.0', SchemaDraft.v6, 0);
		assertIntegerValidation('1.0', SchemaDraft.v7, 0);
		assertIntegerValidation('1.0', SchemaDraft.v2020_12, 0);
		assertIntegerValidation('1.5e1', SchemaDraft.v2020_12, 0);
	});

	test('Validate types', function () {

		const str = '{"number": 3.4, "integer": 42, "string": "some string", "boolean":true, "null":null, "object":{}, "array":[1, 2]}';
		const { textDoc, jsonDoc } = toDocument(str);

		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		let semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object'
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'array'
		});

		assert.strictEqual(semanticErrors!.length, 1);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"number": {
					type: 'number'
				},
				"integer": {
					type: 'integer'
				},
				"string": {
					type: 'string'
				},
				"boolean": {
					type: 'boolean'
				},
				"null": {
					type: 'null'
				},
				"object": {
					type: 'object'
				},
				"array": {
					type: 'array'
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"number": {
					type: 'array'
				},
				"integer": {
					type: 'string'
				},
				"string": {
					type: 'object'
				},
				"boolean": {
					type: 'null'
				},
				"null": {
					type: 'integer'
				},
				"object": {
					type: 'boolean'
				},
				"array": {
					type: 'number'
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 7);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"number": {
					type: 'integer'
				},
			}
		});

		assert.strictEqual(semanticErrors!.length, 1);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"integer": {
					type: 'number'
				},
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"array": {
					type: 'array',
					items: {
						type: 'integer'
					}
				},
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"array": {
					type: 'array',
					items: {
						type: 'string'
					}
				},
			}
		});

		assert.strictEqual(semanticErrors!.length, 2);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"array": false,
			}
		});

		assert.strictEqual(semanticErrors!.length, 1);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"array": true,
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);
	});

	test('Required properties', function () {
		const str = '{"integer": 42, "string": "some string", "boolean":true}';
		const { textDoc, jsonDoc } = toDocument(str);
		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		let semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			required: ['string']
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			required: ['notpresent']
		});

		assert.strictEqual(semanticErrors!.length, 1);
	});

	test('Arrays', function () {

		const str = '[1, 2, 3]';
		const { textDoc, jsonDoc } = toDocument(str);

		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		let semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'array',
			items: {
				type: 'number'
			},
			minItems: 1,
			maxItems: 5
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'array',
			items: {
				type: 'number'
			},
			minItems: 10
		});

		assert.strictEqual(semanticErrors!.length, 1);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'array',
			items: {
				type: 'number'
			},
			maxItems: 2
		});

		assert.strictEqual(semanticErrors!.length, 1);

	});

	test('Strings', function () {

		const str = '{"one":"test"}';
		const { textDoc, jsonDoc } = toDocument(str);
		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		let semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					minLength: 1,
					maxLength: 10
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					minLength: 10,
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 1);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					maxLength: 3,
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 1);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					pattern: '^test$'
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					pattern: 'fail'
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 1);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					pattern: '(?i)^TEST$'
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					pattern: '(?i)^Fail$'
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 1);

		// Patterns may include Unicode character classes.
		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					pattern: '^[\\p{Letter}]+$',
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					pattern: '(?i)^[\\p{Letter}]+$',
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					pattern: '*+ (invalid pattern)',
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					pattern: '(^\\d+(\\-\\d+)?$)|(.+)',
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);


		const schemaWithURI = {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					format: 'uri'
				}
			}
		};

		semanticErrors = validate2(jsonDoc, textDoc, schemaWithURI);
		assert.strictEqual(semanticErrors!.length, 1);
		assert.strictEqual(semanticErrors![0].message, 'String is not a URI: URI with a scheme is expected.');

		semanticErrors = validate('{"one":"http://foo/bar"}', schemaWithURI);
		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate('{"one":""}', schemaWithURI);
		assert.strictEqual(semanticErrors!.length, 1);
		assert.strictEqual(semanticErrors![0].message, 'String is not a URI: URI expected.');

		semanticErrors = validate('{"one":"//foo/bar"}', schemaWithURI);
		assert.strictEqual(semanticErrors!.length, 1);
		assert.strictEqual(semanticErrors![0].message, 'String is not a URI: URI with a scheme is expected.');

		const schemaWithURIReference = {
			type: 'object',
			properties: {
				"one": {
					type: 'string',
					format: 'uri-reference'
				}
			}
		};

		semanticErrors = validate('{"one":""}', schemaWithURIReference);
		assert.strictEqual(semanticErrors!.length, 1, 'uri-reference');
		assert.strictEqual(semanticErrors![0].message, 'String is not a URI: URI expected.');

		semanticErrors = validate('{"one":"//foo/bar"}', schemaWithURIReference);
		assert.strictEqual(semanticErrors!.length, 0, 'uri-reference');

		semanticErrors = validate('{"one":"../foo/bar.json#/a%20b"}', schemaWithURIReference);
		assert.strictEqual(semanticErrors!.length, 0, 'uri-reference');

		semanticErrors = validate('{"one":"\\\\\\\\server\\\\share\\\\file.txt"}', schemaWithURIReference);
		assert.strictEqual(semanticErrors!.length, 1, 'uri-reference with backslashes');
		assert.strictEqual(semanticErrors![0].message, 'String is not a URI: URI must not contain backslashes or whitespace.');

		semanticErrors = validate('{"one":"foo bar"}', schemaWithURIReference);
		assert.strictEqual(semanticErrors!.length, 1, 'uri-reference with whitespace');

		semanticErrors = validate('{"one":"http:\\\\foo"}', schemaWithURI);
		assert.strictEqual(semanticErrors!.length, 1, 'uri with backslash');

		const schemaWithHostname = {
			type: 'object',
			properties: {
				"hostname": {
					type: 'string',
					format: 'hostname'
				}
			}
		};

		semanticErrors = validate('{"hostname":"code.visualstudio.com"}', schemaWithHostname);
		assert.strictEqual(semanticErrors!.length, 0, "hostname");

		semanticErrors = validate('{"hostname":"foo/bar"}', schemaWithHostname);
		assert.strictEqual(semanticErrors!.length, 1, "hostname");
		assert.strictEqual(semanticErrors![0].message, 'String is not a hostname.');

		const schemaWithIPv4 = {
			type: 'object',
			properties: {
				"hostaddr4": {
					type: 'string',
					format: 'ipv4'
				}
			}
		};

		semanticErrors = validate('{"hostaddr4":"127.0.0.1"}', schemaWithIPv4);
		assert.strictEqual(semanticErrors!.length, 0, "hostaddr4");

		semanticErrors = validate('{"hostaddr4":"1916:0:0:0:0:F00:1:81AE"}', schemaWithIPv4);
		assert.strictEqual(semanticErrors!.length, 1, "hostaddr4");
		assert.strictEqual(semanticErrors![0].message, 'String is not an IPv4 address.');

		const schemaWithIPv6 = {
			type: 'object',
			properties: {
				"hostaddr6": {
					type: 'string',
					format: 'ipv6'
				}
			}
		};

		semanticErrors = validate('{"hostaddr6":"1916:0:0:0:0:F00:1:81AE"}', schemaWithIPv6);
		assert.strictEqual(semanticErrors!.length, 0, "hostaddr6");

		semanticErrors = validate('{"hostaddr6":"127.0.0.1"}', schemaWithIPv6);
		assert.strictEqual(semanticErrors!.length, 1, "hostaddr6");
		assert.strictEqual(semanticErrors![0].message, 'String is not an IPv6 address.');

		const schemaWithEMail = {
			type: 'object',
			properties: {
				"mail": {
					type: 'string',
					format: 'email'
				}
			}
		};

		semanticErrors = validate('{"mail":"foo@bar.com"}', schemaWithEMail);
		assert.strictEqual(semanticErrors!.length, 0, "email");

		semanticErrors = validate('{"mail":"foo"}', schemaWithEMail);
		assert.strictEqual(semanticErrors!.length, 1, "email");
		assert.strictEqual(semanticErrors![0].message, 'String is not an e-mail address.');

		const schemaWithColor = {
			type: 'object',
			properties: {
				"color": {
					type: 'string',
					format: 'color-hex'
				}
			}
		};

		semanticErrors = validate('{"color":"#FF00FF"}', schemaWithColor);
		assert.strictEqual(semanticErrors!.length, 0, "email");

		semanticErrors = validate('{"color":"#FF00F"}', schemaWithColor);
		assert.strictEqual(semanticErrors!.length, 1, "email");
		assert.strictEqual(semanticErrors![0].message, 'Invalid color format. Use #RGB, #RGBA, #RRGGBB or #RRGGBBAA.');


		const schemaWithDateTime = {
			type: 'object',
			properties: {
				"date-time": {
					type: 'string',
					format: 'date-time'
				},
				"date": {
					type: 'string',
					format: 'date'
				},
				"time": {
					type: 'string',
					format: 'time'
				}

			}
		};

		semanticErrors = validate('{"date-time":"1985-04-12T23:20:50.52Z"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 0, "date-time");

		semanticErrors = validate('{"date-time":"1996-12-19T16:39:57-08:00"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 0, "date-time");

		semanticErrors = validate('{"date-time":"1990-12-31T23:59:60Z"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 0, "date-time");

		semanticErrors = validate('{"date-time":"1937-01-01T12:00:27.87+00:20"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 0, "date-time");

		semanticErrors = validate('{"date-time":"198a-04-12T23:20:50.52Z"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 1, "date-time");
		assert.strictEqual(semanticErrors![0].message, 'String is not a RFC3339 date-time.');

		semanticErrors = validate('{"date-time":"198a-04-12"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 1, "date-time");
		assert.strictEqual(semanticErrors![0].message, 'String is not a RFC3339 date-time.');

		semanticErrors = validate('{"date-time":""}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 1, "date-time");
		assert.strictEqual(semanticErrors![0].message, 'String is not a RFC3339 date-time.');

		semanticErrors = validate('{"date":"1937-01-01"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 0, "date");

		semanticErrors = validate('{"date":"23:20:50.52Z"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 1, "date");
		assert.strictEqual(semanticErrors![0].message, 'String is not a RFC3339 date.');

		semanticErrors = validate('{"time":"23:20:50.52Z"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 0, "time");

		semanticErrors = validate('{"time":"198a-04-12T23:20:50.52Z"}', schemaWithDateTime);
		assert.strictEqual(semanticErrors!.length, 1, "time");
		assert.strictEqual(semanticErrors![0].message, 'String is not a RFC3339 time.');

		const schemaWithDuration = {
			type: 'object',
			properties: {
				"duration": {
					type: 'string',
					format: 'duration'
				}
			}
		};

		// Valid durations - basic components
		semanticErrors = validate('{"duration":"P1Y"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - 1 year");

		semanticErrors = validate('{"duration":"P1M"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - 1 month");

		semanticErrors = validate('{"duration":"P1D"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - 1 day");

		semanticErrors = validate('{"duration":"PT1H"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - 1 hour");

		semanticErrors = validate('{"duration":"PT1M"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - 1 minute");

		semanticErrors = validate('{"duration":"PT1S"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - 1 second");

		// Valid durations - combinations
		semanticErrors = validate('{"duration":"P1Y2M3DT4H5M6S"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - full duration");

		semanticErrors = validate('{"duration":"P1Y2M3DT4H5M6.5S"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - with fractional seconds");

		semanticErrors = validate('{"duration":"P3W"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - weeks");

		semanticErrors = validate('{"duration":"PT0S"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - zero seconds");

		semanticErrors = validate('{"duration":"P0D"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 0, "duration - zero days");

		// Invalid durations
		semanticErrors = validate('{"duration":"1Y"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 1, "duration - missing P");
		assert.strictEqual(semanticErrors![0].message, 'String is not an ISO 8601 duration.');

		semanticErrors = validate('{"duration":"P"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 1, "duration - P only");
		assert.strictEqual(semanticErrors![0].message, 'String is not an ISO 8601 duration.');

		semanticErrors = validate('{"duration":"PT"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 1, "duration - PT only");
		assert.strictEqual(semanticErrors![0].message, 'String is not an ISO 8601 duration.');

		semanticErrors = validate('{"duration":"P1H"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 1, "duration - hours without T");
		assert.strictEqual(semanticErrors![0].message, 'String is not an ISO 8601 duration.');

		semanticErrors = validate('{"duration":"P1S"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 1, "duration - seconds without T");
		assert.strictEqual(semanticErrors![0].message, 'String is not an ISO 8601 duration.');

		semanticErrors = validate('{"duration":"not-a-duration"}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 1, "duration - random string");
		assert.strictEqual(semanticErrors![0].message, 'String is not an ISO 8601 duration.');

		semanticErrors = validate('{"duration":""}', schemaWithDuration);
		assert.strictEqual(semanticErrors!.length, 1, "duration - empty string");
		assert.strictEqual(semanticErrors![0].message, 'String is not an ISO 8601 duration.');

		const schemaWithUUID = {
			type: 'object',
			properties: {
				"id": {
					type: 'string',
					format: 'uuid'
				}
			}
		};

		// Valid UUIDs
		semanticErrors = validate('{"id":"550e8400-e29b-41d4-a716-446655440000"}', schemaWithUUID);
		assert.strictEqual(semanticErrors!.length, 0, "uuid - lowercase valid");

		semanticErrors = validate('{"id":"550E8400-E29B-41D4-A716-446655440000"}', schemaWithUUID);
		assert.strictEqual(semanticErrors!.length, 0, "uuid - uppercase valid");

		semanticErrors = validate('{"id":"00000000-0000-0000-0000-000000000000"}', schemaWithUUID);
		assert.strictEqual(semanticErrors!.length, 0, "uuid - nil UUID valid");

		semanticErrors = validate('{"id":"FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF"}', schemaWithUUID);
		assert.strictEqual(semanticErrors!.length, 0, "uuid - max UUID valid");

		// Invalid UUIDs
		semanticErrors = validate('{"id":"550e8400-e29b-41d4-a716"}', schemaWithUUID);
		assert.strictEqual(semanticErrors!.length, 1, "uuid - too short");
		assert.strictEqual(semanticErrors![0].message, 'String is not a valid UUID.');

		semanticErrors = validate('{"id":"550e8400e29b41d4a716446655440000"}', schemaWithUUID);
		assert.strictEqual(semanticErrors!.length, 1, "uuid - no hyphens");
		assert.strictEqual(semanticErrors![0].message, 'String is not a valid UUID.');

		semanticErrors = validate('{"id":"550e8400-e29b-41d4-a716-44665544000g"}', schemaWithUUID);
		assert.strictEqual(semanticErrors!.length, 1, "uuid - invalid character");
		assert.strictEqual(semanticErrors![0].message, 'String is not a valid UUID.');

		semanticErrors = validate('{"id":"550e8400-e29b-41d4-a716-4466554400000"}', schemaWithUUID);
		assert.strictEqual(semanticErrors!.length, 1, "uuid - too long");
		assert.strictEqual(semanticErrors![0].message, 'String is not a valid UUID.');

		semanticErrors = validate('{"id":"not-a-uuid"}', schemaWithUUID);
		assert.strictEqual(semanticErrors!.length, 1, "uuid - random string");
		assert.strictEqual(semanticErrors![0].message, 'String is not a valid UUID.');
	});

	for (const format of ['date', 'date-time']) {
		test(`${format} calendar dates`, function () {
			const schema = { type: 'string', format };
			const validDates = [
				'2023-01-31', '2023-02-28', '2023-03-31', '2023-04-30',
				'2023-05-31', '2023-06-30', '2023-07-31', '2023-08-31',
				'2023-09-30', '2023-10-31', '2023-11-30', '2023-12-31',
				'2024-02-29', '2000-02-29', '0000-02-29', '0096-02-29', '0400-02-29'
			];
			const invalidDates = [
				'2023-02-29', '2023-02-30', '2024-02-30', '2024-02-31',
				'2023-04-31', '2023-06-31', '2023-09-31', '2023-11-31',
				'1900-02-29', '2100-02-29', '0100-02-29', '0001-02-29'
			];
			for (const date of validDates) {
				const value = format === 'date' ? date : `${date}T23:30:00-02:00`;
				assert.strictEqual(validate(JSON.stringify(value), schema)!.length, 0, value);
			}
			for (const date of invalidDates) {
				const value = format === 'date' ? date : `${date}T00:30:00+02:00`;
				const diagnostics = validate(JSON.stringify(value), schema)!;
				assert.strictEqual(diagnostics.length, 1, value);
				assert.strictEqual(diagnostics[0].message, `String is not a RFC3339 ${format}.`);
				assert.deepStrictEqual(diagnostics[0].range, toRange(JSON.stringify(value), 0, value.length + 2));
			}
		});
	}

	test('Numbers', function () {

		const str = '{"one": 13.45e+1}';
		const { textDoc, jsonDoc } = toDocument(str);

		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		let semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					minimum: 1,
					maximum: 135
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					minimum: 200,
				}
			}
		});
		assert.strictEqual(semanticErrors!.length, 1, 'below minimum');
		assert.strictEqual(semanticErrors![0].message, 'Value is below the minimum of 200.');

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					maximum: 130,
				}
			}
		});
		assert.strictEqual(semanticErrors!.length, 1, 'above maximum');
		assert.strictEqual(semanticErrors![0].message, 'Value is above the maximum of 130.');

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					minimum: 134.5,
					exclusiveMinimum: true
				}
			}
		});
		assert.strictEqual(semanticErrors!.length, 1, 'at exclusive mininum');
		assert.strictEqual(semanticErrors![0].message, 'Value is below the exclusive minimum of 134.5.');

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					minimum: 134.5,
					exclusiveMinimum: false
				}
			}
		});
		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					exclusiveMinimum: 134.5
				}
			}
		});
		assert.strictEqual(semanticErrors!.length, 1, 'at exclusive mininum');
		assert.strictEqual(semanticErrors![0].message, 'Value is below the exclusive minimum of 134.5.');

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					maximum: 134.5,
					exclusiveMaximum: true
				}
			}
		});
		assert.strictEqual(semanticErrors!.length, 1, 'at exclusive mininum');
		assert.strictEqual(semanticErrors![0].message, 'Value is above the exclusive maximum of 134.5.');

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					maximum: 134.5,
					exclusiveMaximum: false
				}
			}
		});
		assert.strictEqual(semanticErrors!.length, 0);

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					exclusiveMaximum: 134.5
				}
			}
		});
		assert.strictEqual(semanticErrors!.length, 1, 'at exclusive mininum');
		assert.strictEqual(semanticErrors![0].message, 'Value is above the exclusive maximum of 134.5.');

		semanticErrors = validate2(jsonDoc, textDoc, {
			type: 'object',
			properties: {
				"one": {
					type: 'number',
					minimum: 134.5,
					maximum: 134.5
				}
			}
		});

		assert.strictEqual(semanticErrors!.length, 0, 'equal to min and max');
	});

	test('getNodeFromOffset', function () {
		const content = '{"a": 1,\n\n"d": 2}';
		const { jsonDoc } = toDocument(content);

		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		const node = jsonDoc.getNodeFromOffset(content.indexOf(': 2') + 1);

		assert.strictEqual(node!.type, 'property');
	});


	test('Duplicate keys', function () {
		{
			const { jsonDoc } = toDocument('{"a": 1, "a": 2}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 2, 'Keys should not be the same');
		}
		{
			const { jsonDoc } = toDocument('{"a": { "a": 2, "a": 3}}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 2, 'Keys should not be the same');
		}
		{
			const { jsonDoc } = toDocument('[{ "a": 2, "a": 3, "a": 7}]');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 3, 'Keys should not be the same');
		}
	});

	test('allOf', function () {


		const schema: JSONSchema = {
			id: 'test://schemas/main',
			allOf: [
				{
					type: 'object'
				},
				{
					properties: {
						'prop1': {
							type: 'number'
						}
					}
				},
				{
					properties: {
						'prop2': {
							type: 'boolean'
						}
					}
				}

			]
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": true}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": 123}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('anyOf', function () {


		const schema: JSONSchema = {
			id: 'test://schemas/main',
			anyOf: [
				{
					properties: {
						'prop1': {
							type: 'number'
						}
					}
				},
				{
					properties: {
						'prop2': {
							type: 'boolean'
						}
					}
				}

			]
		};
		{
			const str = '{"prop1": 42, "prop2": true}';
			const { textDoc, jsonDoc } = toDocument(str);
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": 123}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": "a string", "prop2": 123}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('oneOf', function () {



		const schema: JSONSchema = {
			id: 'test://schemas/main',
			oneOf: [
				{
					properties: {
						'prop1': {
							type: 'number'
						}
					}
				},
				{
					properties: {
						'prop2': {
							type: 'boolean'
						}
					}
				}

			]
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": true}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": 123}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": "a string", "prop2": 123}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});


	test('not', function () {
		const schema: JSONSchema = {
			id: 'test://schemas/main',
			not: {
				properties: {
					'prop1': {
						type: 'number'
					}
				}
			}

		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": true}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": "test"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});


	test('if/then/else', function () {
		const schema: JSONSchema = {
			id: 'test://schemas/main',
			if: {
				properties: {
					foo: {
						const: 'bar'
					}
				}
			},
			then: {
				properties: {
					abc: {
						type: 'boolean'
					}
				}
			},
			else: {
				properties: {
					abc: {
						type: 'string'
					}
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "bar", "abc": true}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "bar", "abc": "baz"}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "test", "abc": true}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "test", "abc": "baz"}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('nested if/then/else', function () {
		const schema: JSONSchema = {
			id: 'test://schemas/main',
			if: {
				properties: {
					foo: {
						const: 'bar'
					}
				}
			},
			then: {
				properties: {
					abc: {
						type: 'boolean'
					}
				}
			},
			else: {
				if: {
					properties: {
						foo: {
							const: 'baz'
						}
					}
				},
				then: {
					properties: {
						abc: {
							type: 'array'
						}
					}
				},
				else: {
					properties: {
						abc: {
							type: 'string'
						}
					}
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "bar", "abc": true}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "bar", "abc": "baz"}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "baz", "abc": []}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "baz", "abc": "baz"}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "test", "abc": true}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "test", "abc": "baz"}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('minProperties', function () {

		const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": true}');

		const schema: JSONSchema = {
			minProperties: 2
		};

		let semanticErrors = validate2(jsonDoc, textDoc, schema);
		assert.strictEqual(semanticErrors!.length, 0);

		schema.minProperties = 1;

		semanticErrors = validate2(jsonDoc, textDoc, schema);
		assert.strictEqual(semanticErrors!.length, 0);

		schema.minProperties = 3;

		semanticErrors = validate2(jsonDoc, textDoc, schema);
		assert.strictEqual(semanticErrors!.length, 1);
	});

	test('maxProperties', function () {

		const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": true}');

		const schema: JSONSchema = {
			maxProperties: 2
		};

		let semanticErrors = validate2(jsonDoc, textDoc, schema);
		assert.strictEqual(semanticErrors!.length, 0);

		schema.maxProperties = 3;

		semanticErrors = validate2(jsonDoc, textDoc, schema);
		assert.strictEqual(semanticErrors!.length, 0);

		schema.maxProperties = 1;

		semanticErrors = validate2(jsonDoc, textDoc, schema);
		assert.strictEqual(semanticErrors!.length, 1);
	});

	test('patternProperties', function () {
		let schema: JSONSchema = {
			id: 'test://schemas/main',
			patternProperties: {
				'^prop\\d$': {
					type: 'number'
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": 42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": true}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": 123, "aprop3": true}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		schema = {
			id: 'test://schemas/main',
			patternProperties: {
				'^prop\\d$': true,
				'^invalid$': false
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42 }');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"invalid": 42 }');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			id: 'test://schemas/main',
			patternProperties: {
				'(?i)^foo$': true
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"Foo": 42 }');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// PatternProperties may include Unicode character classes.
		schema = {
			id: 'test://schemas/main',
			patternProperties: {
				'^letter\\p{Letter}$': true,
				'(?i)^number\\p{Number}$': true,
			},
			additionalProperties: false,
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"letterZ": [], "NumBer2": [], "number3": []}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"other": []}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"letter9": [], "NumberZ": []}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 2);
		}
	});

	test('additionalProperties', function () {

		let schema: JSONSchema = {
			additionalProperties: {
				type: 'number'
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": 42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": true}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			properties: {
				"prop1": {
					type: 'boolean'
				}
			},
			additionalProperties: {
				type: 'number'
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": true, "prop2": 42}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		schema = {
			properties: {
				"prop1": {
					type: 'boolean'
				}
			},
			additionalProperties: false
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": true, "prop2": 42}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": true}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('unevaluatedProperties', function () {

		let schema: JSONSchema = {
			properties: {
				prop1: {
					type: 'number'
				}
			},
			unevaluatedProperties: false
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 42, "prop2": true}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			properties: {
				prop1: {
					type: 'number'
				}
			},
			unevaluatedProperties: {
				type: 'number'
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": true, "prop2": true}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 2);
		}
		schema = {
			allOf: [
				{
					properties: {
						prop1: {
							type: 'number'
						}
					},
				},
				{
					properties: {
						prop2: {
							type: 'number'
						}
					},
				},
			],
			unevaluatedProperties: false
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 23, "prop2": 42}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop3": true}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			anyOf: [
				{
					properties: {
						prop1: {
							type: 'number'
						}
					},
					patternProperties: {
						['^x']: {
							type: 'boolean'
						}
					}
				},
				{
					properties: {
						prop2: {
							type: 'number'
						}
					},
				},
			],
			unevaluatedProperties: false
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 12, "prop2": 23, "x": true, "y": 23}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			oneOf: [
				{
					properties: {
						prop1: {
							type: 'number'
						}
					},
					additionalProperties: {
						type: 'boolean'
					}
				},
				{
					properties: {
						prop2: {
							type: 'number'
						}
					},
					required: ['prop2']
				},
			],
			unevaluatedProperties: false
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 12, "prop3": true }');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		schema = {
			"title": "Vehicle",
			"type": "object",
			"oneOf": [
				{
					"title": "Car",
					"required": ["wheels", "headlights"],
					"properties": {
						"wheels": {},
						"headlights": {}
					}
				},
				{
					"title": "Boat",
					"required": ["pontoons"],
					"properties": {
						"pontoons": {}
					}
				},
				{
					"title": "Plane",
					"required": ["wings"],
					"properties": {
						"wings": {}
					}
				}
			],
			"unevaluatedProperties": false
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"pontoons": 1}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"pontoons": 1, "wheels" 2}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			if: {
				properties: {
					prop1: {
						type: 'number'
					}
				},
			},
			then: {
				required: ['prop2'],
				properties: {
					prop2: {
						type: 'boolean'
					}
				},
			},
			else: {
				required: ['prop3'],
				properties: {
					prop3: {
						type: 'boolean'
					}
				},
			},
			unevaluatedProperties: false
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop1": 12, "prop2": true }');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('enum', function () {
		let schema: JSONSchema = {
			properties: {
				'prop': {
					enum: ['violin', 'harmonica', 'banjo']
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": "harmonica"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": "harp"}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			properties: {
				'prop': {
					enum: [1, 42, 999]
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": 42}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": 1337}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}


		schema = {
			properties: {
				'prop': {
					enum: ['violin', { "name": "David" }, null]
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": { "name": "David" }}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('const', function () {
		const schema: JSONSchema = {
			properties: {
				'prop': {
					const: 'violin'
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": "violin"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": "harmonica"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assert.strictEqual(semanticErrors![0].code, ErrorCode.EnumValueMismatch);
		}
		{
			const schema = {
				properties: {
					'prop': {
						const: { foo: 2 }
					}
				}
			};
			const { textDoc, jsonDoc } = toDocument('{"prop": { "foo": 2 }');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('oneOf const', function () {
		const schema: JSONSchema = {
			properties: {
				'prop': {
					oneOf: [
						{
							"const": 0,
							"title": "Value of 0"
						},
						{
							"const": 1,
							"title": "Value of 1"
						},
						{
							"const": 2,
							"title": "Value of 2"
						}
					]
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": 0}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": 4}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assert.strictEqual(semanticErrors![0].code, ErrorCode.EnumValueMismatch);
		}
	});

	test('propertyNames', function () {
		const schema: JSONSchema = {
			propertyNames: {
				type: 'string',
				minLength: 2,
				maxLength: 6
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"violin": true}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"harmonica": false, "violin": true}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assert.strictEqual(semanticErrors![0].message, "String is longer than the maximum length of 6.");
		}
	});

	test('uniqueItems', function () {

		const { textDoc, jsonDoc } = toDocument('[1, 2, 3]');

		const schema: JSONSchema = {
			type: 'array',
			uniqueItems: true
		};
		{
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, 2, 3, 2]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, 2, "string", 52, "string"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('containsItem', function () {

		const schema: JSONSchema = {
			type: 'array',
			contains: { type: "number", const: 3 }
		};
		{
			const { textDoc, jsonDoc } = toDocument('[1, 2, 3]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, 2, 5]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('minContains / maxContains', function () {

		let schema: JSONSchema = {
			type: 'array',
			contains: { type: "string" },
			"minContains": 1,
			"maxContains": 3
		};
		{
			const { textDoc, jsonDoc } = toDocument('["1", 2, 3]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, 2, 3]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('["1", "2", "3", 4]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('["1", "2", "3", "4"]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			type: 'array',
			contains: { type: "string" },
			"minContains": 0,
			"maxContains": 1
		};
		{
			const { textDoc, jsonDoc } = toDocument('[ 1 ]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[ 1, "1" ]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[ 1, "1", "2" ]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('items as array / prefixItems', function () {
		let schema: JSONSchema = {
			type: 'array',
			items: [
				{
					type: 'integer'
				},
				{
					type: 'boolean'
				},
				{
					type: 'string'
				}
			]
		};
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('["string", 1, true]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 3);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string", "another", 42]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		schema = {
			type: 'array',
			prefixItems: [
				{
					type: 'integer'
				},
				{
					type: 'boolean'
				}
			],
			items: {
				type: 'string'
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string", "another"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string", "another", 1]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('additionalItems', function () {
		let schema: JSONSchema = {
			type: 'array',
			items: [
				{
					type: 'integer'
				},
				{
					type: 'boolean'
				},
				{
					type: 'string'
				}
			],
			additionalItems: false
		};
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string", 42]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			type: 'array',
			items: [
				{
					type: 'integer'
				},
				{
					type: 'boolean'
				},
				{
					type: 'string'
				}
			],
			additionalItems: {
				type: "boolean"
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string", false, true]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string", true, "Hello"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});


	test('unevaluatedItems', function () {
		let schema: JSONSchema = {
			type: 'array',
			items: [
				{
					type: 'integer'
				},
				{
					type: 'boolean'
				}
			],
			unevaluatedItems: false
		};
		{
			const { textDoc, jsonDoc } = toDocument('[1, true]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, "string", 42]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 2);
		}
		schema = {
			anyOf: [
				{
					type: 'array',
					items: [
						{
							type: 'integer'
						},
						{
							type: 'integer'
						}
					],
				},
				{
					type: 'array',
					items: [
						{
							type: 'integer'
						},
						{
							type: 'boolean'
						},
						{
							type: 'boolean'
						}
					],
				},
			],
			unevaluatedItems: false
		};
		{
			const { textDoc, jsonDoc } = toDocument('[1, 1]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, true]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[1, true, true, true, "Hello"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 2);
		}
		schema = {
			"type": "array",
			"prefixItems": [{ "type": "string" }, { "type": "string" }],
			"contains": { "type": "string", "minLength": 3 },
			"unevaluatedItems": false
		};
		{
			const { textDoc, jsonDoc } = toDocument('["Hello", "Hello", "1"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('["Hello", "Hello", "Hello"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('["Hello", "Hello", "1", "Hello"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			"type": "array",
			"items": [{ "type": "string" }, { "type": "string" }],
			"contains": { "type": "string", "minLength": 3 },
			"unevaluatedItems": false
		};
		{
			const { textDoc, jsonDoc } = toDocument('["Hello", "Hello", "1"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument('["Hello", "Hello", "Hello"]');

			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('multipleOf', function () {
		const schema: JSONSchema = {
			type: 'array',
			items: {
				type: 'integer',
				multipleOf: 2
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('[42]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);

			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[43]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);

			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('multipleOf with floats', function () {
		let schema: JSONSchema = {
			type: 'array',
			items: {
				type: 'number',
				multipleOf: 2e-4
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('[0.0002,0.2,0.64,2e+6,2.2e+10]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);

			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('[2e-5,2e-10,1e-4]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);

			assert.strictEqual(semanticErrors!.length, 3);
		}
		schema = {
			type: 'array',
			items: {
				type: 'number',
				multipleOf: 2.000000001
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('[2.000000001e5,6.000000003e8]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);

			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('dependencies with array / dependentRequired', function () {
		let schema: JSONSchema = {
			type: 'object',
			properties: {
				a: {
					type: 'boolean'
				}
			},
			dependencies: {
				a: ['b']
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"a":true, "b":42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);

			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);

			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"a":true}');

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			"type": "object",

			"properties": {
				"name": { "type": "string" },
				"credit_card": { "type": "number" },
				"billing_address": { "type": "string" }
			},

			"required": ["name"],

			"dependentRequired": {
				"credit_card": ["billing_address"]
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument(`{
				"name": "John Doe",
				"credit_card": 5555555555555555,
				"billing_address": "555 Debtor's Lane"
			  }`);
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument(`{
				"name": "John Doe",
				"credit_card": 5555555555555555
			  }`);
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument(`{
				"name": "John Doe",
				"billing_address": "555 Debtor's Lane"
			  }`);
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('dependencies with schema / dependentSchemas', function () {
		let schema: JSONSchema = {
			type: 'object',
			properties: {
				a: {
					type: 'boolean'
				}
			},
			dependencies: {
				a: {
					properties: {
						b: {
							type: 'integer'
						}
					}
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"a":true, "b":42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"a":true}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"a":true, "b": "string"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		schema = {
			"type": "object",

			"properties": {
				"name": { "type": "string" },
				"credit_card": { "type": "number" }
			},

			"required": ["name"],

			"dependentSchemas": {
				"credit_card": {
					"properties": {
						"billing_address": { "type": "string" }
					},
					"required": ["billing_address"]
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument(`{
				"name": "John Doe",
				"credit_card": 5555555555555555,
				"billing_address": "555 Debtor's Lane"
			  }`);
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument(`{
				"name": "John Doe",
				"credit_card": 5555555555555555
			  }`);
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
		{
			const { textDoc, jsonDoc } = toDocument(`{
				"name": "John Doe",
				"billing_address": "555 Debtor's Lane"
			  }`);
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const typeErrorSchema: JSONSchema = {
				"type": "object",
				"dependentSchemas": {
					"foo": {
						"properties": {
							"bar": { "type": "string" }
						}
					}
				}
			};
			const content = '{"foo": true, "bar": 123}';
			const { textDoc, jsonDoc } = toDocument(content);
			const semanticErrors = validate2(jsonDoc, textDoc, typeErrorSchema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
			// The error should be on the value `123`, not on the key `"bar"`
			const expectedValueOffset = content.indexOf('123');
			const actualRange = semanticErrors![0].range;
			assert.deepEqual(actualRange, toRange(content, expectedValueOffset, 3), 
				'Type error should be on property value, not key');
		}
		{
			const addlPropsSchema: JSONSchema = {
				"type": "object",
				"dependentSchemas": {
					"foo": {
						"additionalProperties": false,
						"properties": {
							"foo": { "type": "boolean" }
						}
					}
				}
			};
			// "bar" is not allowed when foo is present - error should be on "bar" key
			const content = '{"foo": true, "bar": 123}';
			const { textDoc, jsonDoc } = toDocument(content);
			const semanticErrors = validate2(jsonDoc, textDoc, addlPropsSchema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
			// For additionalProperties, the error should be on the key "bar"
			const expectedKeyOffset = content.indexOf('"bar"');
			const actualRange = semanticErrors![0].range;
			assert.deepEqual(actualRange, toRange(content, expectedKeyOffset, 5), 
				'additionalProperties error should be on property key');
		}
		{
			const requiredSchema: JSONSchema = {
				"type": "object",
				"dependentSchemas": {
					"foo": {
						"required": ["missing"]
					}
				}
			};
			// "missing" is required when "foo" is present, error should be on the object
			const content = '{"foo": true}';
			const { textDoc, jsonDoc } = toDocument(content);
			const semanticErrors = validate2(jsonDoc, textDoc, requiredSchema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
			// Error should be on the full object, not just the opening brace
			assert.deepEqual(semanticErrors![0].range, toRange(content, 0, content.length));
		}
		{
			const nestedSchema: JSONSchema = {
				"type": "object",
				"properties": {
					"outer": {
						"type": "object",
						"dependentSchemas": {
							"foo": {
								"required": ["missing"]
							}
						}
					}
				}
			};
			// The outer object is a property value, when foo is present, "missing" is required
			const content = '{"outer": {"foo": true}}';
			const { textDoc, jsonDoc } = toDocument(content);
			const semanticErrors = validate2(jsonDoc, textDoc, nestedSchema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
			// The error should be on the full inner object
			const innerObjectStart = content.indexOf('{"foo"');
			const innerObjectLength = content.length - innerObjectStart - 1; // exclude outer }
			const actualRange = semanticErrors![0].range;
			assert.deepEqual(actualRange, toRange(content, innerObjectStart, innerObjectLength), 
				'Required error should be on the full object value');
		}
	});

	test('type as array', function () {
		const schema: JSONSchema = {
			type: 'object',
			properties: {
				'prop': {
					type: ['number', 'string']
				}
			}
		};

		{
			const { textDoc, jsonDoc } = toDocument('{"prop": 42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": "string"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": true}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('deprecated', function () {

		let schema: JSONSchema = {
			type: 'object',
			properties: {
				'prop': {
					deprecationMessage: "Prop is deprecated"
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": 42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}

		schema = {
			type: 'object',
			properties: {
				'prop': {
					deprecated: true
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": 42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}

		schema = {
			deprecated: true,
			type: 'object'
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"prop": 42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}

	});

	test('deprecated alternative in anyOf is selected when it matches (#304)', function () {
		// The value matches the second (deprecated) branch. The deprecation warning must not make
		// that branch look like a non-match, otherwise the non-matching `const` branch is reported
		// instead of the expected "Value is deprecated".
		const schema: JSONSchema = {
			type: 'object',
			properties: {
				'key': {
					anyOf: [
						{ type: 'string', const: 'unused literal' },
						{ type: 'string', pattern: '^text value$', deprecated: true }
					]
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{ "key": "text value" }');
			const semanticErrors = validate2(jsonDoc, textDoc, schema)!;
			assert.strictEqual(semanticErrors.length, 1);
			assert.strictEqual(semanticErrors[0].code, ErrorCode.Deprecated);
		}

		// A value that matches neither branch still reports the non-match, unaffected by the fix.
		{
			const { textDoc, jsonDoc } = toDocument('{ "key": "other value" }');
			const semanticErrors = validate2(jsonDoc, textDoc, schema)!;
			assert.strictEqual(semanticErrors.length, 1);
			assert.notStrictEqual(semanticErrors[0].code, ErrorCode.Deprecated);
		}
	});

	test('Strings with spaces', function () {

		const { textDoc, jsonDoc } = toDocument('{"key1":"first string", "key2":["second string"]}');
		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		let node = jsonDoc.getNodeFromOffset(9);
		assert.strictEqual(getNodeValue(node!), 'first string');

		node = jsonDoc.getNodeFromOffset(34);
		assert.strictEqual(getNodeValue(node!), 'second string');

	});

	test('Schema information on node', function () {

		const { jsonDoc } = toDocument('{"key":42}');
		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		const schema: JSONSchema = {
			type: 'object',
			properties: {
				'key': {
					oneOf: [{
						type: 'number',
						description: 'this is a number'
					}, {
						type: 'string',
						description: 'this is a string'
					}]
				}
			}
		};

		const node = jsonDoc.getNodeFromOffset(7);
		assert.strictEqual(node!.type, 'number');
		assert.strictEqual(getNodeValue(node!), 42);

		const matchingSchemas = jsonDoc.getMatchingSchemas(schema);
		const schemas = matchingSchemas.filter((s) => s.node === node && !s.inverted).map((s) => s.schema);

		assert.ok(Array.isArray(schemas));
		// 0 is the most specific schema,
		// 1 is the schema that contained the "oneOf" clause,
		assert.strictEqual(schemas.length, 2);
		assert.strictEqual(schemas[0].description, 'this is a number');
	});

	test('parse with comments', function () {

		function parse<T>(v: string): T {
			const { jsonDoc } = toDocument(v);
			assert.equal(jsonDoc.syntaxErrors.length, 0);
			return <T>getNodeValue(jsonDoc.root!);
		}

		let value = parse<{ far: string; }>('// comment\n{\n"far": "boo"\n}');
		assert.equal(value.far, 'boo');

		value = parse<{ far: string; }>('/* comm\nent\nent */\n{\n"far": "boo"\n}');
		assert.equal(value.far, 'boo');

		value = parse<{ far: string; }>('{\n"far": "boo"\n}');
		assert.equal(value.far, 'boo');

	});

	test('parse with comments collected', function () {

		function assertParse(v: string, expectedComments: number): void {
			const { jsonDoc } = toDocument(v);
			assert.equal(jsonDoc.comments.length, expectedComments);
		}

		assertParse('// comment\n{\n"far": "boo"\n}', 1);
		assertParse('/* comm\nent\nent */\n{\n"far": "boo"\n}', 1);
		assertParse('{\n"far": "boo"\n}', 0);
	});

	test('validate alternatives', function () {
		const schema: JSONSchema = {
			type: 'object',
			properties: {
				'key': {
					oneOf: [{
						type: 'object',
						properties: {
							type: {
								enum: ['foo']
							},
							prop1: {
								type: 'boolean'
							},
							prop2: {
								type: 'boolean'
							}
						}
					}, {
						type: 'object',
						properties: {
							type: {
								enum: ['bar']
							},
							prop2: {
								type: 'number'
							}
						}
					}]
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"key":{"type":"foo", "prop2":1 }}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assert.strictEqual(semanticErrors![0].message, 'Incorrect type. Expected "boolean".');
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"key":{"type":"bar", "prop1":true, "prop2":false }}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assert.strictEqual(semanticErrors![0].message, 'Incorrect type. Expected "number".');
		}
	});

	test('validate alternatives 2', function () {
		const schema: JSONSchema = {
			type: 'object',
			properties: {
				'key': {
					oneOf: [{
						type: 'object',
						properties: {
							type: {
								enum: ['foo']
							},
							prop1: {
								enum: ['v1, v2']
							},
							prop2: {
								enum: ['w1', 'w2']
							}
						}
					}, {
						type: 'object',
						properties: {
							type: {
								enum: ['bar']
							},
							prop2: {
								enum: ['x1', 'x2']
							}
						}
					}]
				}
			}
		};
		{
			const { textDoc, jsonDoc } = toDocument('{"key":{"type":"foo", "prop2":"x1" }}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assert.strictEqual(semanticErrors![0].message, 'Value is not accepted. Valid values: "w1", "w2".');
		}
		{
			const { textDoc, jsonDoc } = toDocument('{"key":{"type":"bar", "prop1":"v1", "prop2":"w1" }}');
			assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assert.strictEqual(semanticErrors![0].message, 'Value is not accepted. Valid values: "x1", "x2".');
		}
	});

	test('enum value merge', function () {
		const schema: JSONSchema = {
			type: 'object',
			properties: {
				'key': {
					oneOf: [{
						enum: ["a", "b"]
					}, {
						enum: ["c", "d"]
					}]
				}
			}
		};

		const { textDoc, jsonDoc } = toDocument('{"key":3 }');
		assert.strictEqual(jsonDoc.syntaxErrors.length, 0);

		const semanticErrors = validate2(jsonDoc, textDoc, schema);
		assert.strictEqual(semanticErrors!.length, 1);
		assert.strictEqual(semanticErrors![0].message, 'Value is not accepted. Valid values: "a", "b", "c", "d".');
	});

	test('validate DocumentLanguageSettings: trailingCommas', async function () {
		const { textDoc, jsonDoc } = toDocument('{ "pages": [  "pages/index", "pages/log", ] }');

		const ls = getLanguageService({});
		let res = await ls.doValidation(textDoc, jsonDoc);
		assert.strictEqual(res.length, 1);
		assert.strictEqual(res[0].message, 'Trailing comma');
		assert.strictEqual(res[0].severity, DiagnosticSeverity.Error);

		res = await ls.doValidation(textDoc, jsonDoc, {});
		assert.strictEqual(res.length, 1);
		assert.strictEqual(res[0].message, 'Trailing comma');
		assert.strictEqual(res[0].severity, DiagnosticSeverity.Error);

		res = await ls.doValidation(textDoc, jsonDoc, { trailingCommas: 'warning' });
		assert.strictEqual(res.length, 1);
		assert.strictEqual(res[0].message, 'Trailing comma');
		assert.strictEqual(res[0].severity, DiagnosticSeverity.Warning);

		res = await ls.doValidation(textDoc, jsonDoc, { trailingCommas: 'ignore' });
		assert.strictEqual(res.length, 0);

		const schema: JSONSchema = { type: 'object', required: ['foo'] };
		res = await ls.doValidation(textDoc, jsonDoc, { trailingCommas: 'ignore' }, schema);
		assert.strictEqual(res.length, 1);
		assert.strictEqual(res[0].message, 'Missing property "foo".');
	});

	test('validate DocumentLanguageSettings: comments', async function () {
		const { textDoc, jsonDoc } = toDocument('{ "count": 1 /* change */ }');

		const ls = getLanguageService({});
		ls.configure({ allowComments: false });
		let res = await ls.doValidation(textDoc, jsonDoc);
		assert.strictEqual(res.length, 1);
		assert.strictEqual(res[0].message, 'Comments are not permitted in JSON.');
		assert.strictEqual(res[0].severity, DiagnosticSeverity.Error);

		res = await ls.doValidation(textDoc, jsonDoc, {});
		assert.strictEqual(res.length, 1);
		assert.strictEqual(res[0].message, 'Comments are not permitted in JSON.');
		assert.strictEqual(res[0].severity, DiagnosticSeverity.Error);

		res = await ls.doValidation(textDoc, jsonDoc, { comments: 'ignore' });
		assert.strictEqual(res.length, 0);

		res = await ls.doValidation(textDoc, jsonDoc, { comments: 'warning' });
		assert.strictEqual(res.length, 1);
		assert.strictEqual(res[0].message, 'Comments are not permitted in JSON.');
		assert.strictEqual(res[0].severity, DiagnosticSeverity.Warning);

	});

	test('discriminator optimization: object with const property - oneOf', function () {
		// Test basic discriminator optimization with const values
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'object',
					properties: {
						type: { const: 'cat' },
						meow: { type: 'string' }
					}
				},
				{
					type: 'object',
					properties: {
						type: { const: 'dog' },
						bark: { type: 'string' }
					}
				},
				{
					type: 'object',
					properties: {
						type: { const: 'bird' },
						chirp: { type: 'string' }
					}
				}
			]
		};

		// Valid: matches cat schema
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "cat", "meow": "meow"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Valid: matches dog schema
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "dog", "bark": "woof"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Invalid: type matches cat but property type is wrong
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "cat", "meow": 123}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assert.strictEqual(semanticErrors![0].message, 'Incorrect type. Expected "string".');
		}

		// Invalid: unknown discriminator value
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "fish", "swim": "yes"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('discriminator optimization: object with const property - anyOf', function () {
		const schema: JSONSchema = {
			anyOf: [
				{
					type: 'object',
					properties: {
						kind: { const: 'circle' },
						radius: { type: 'number' }
					}
				},
				{
					type: 'object',
					properties: {
						kind: { const: 'square' },
						side: { type: 'number' }
					}
				}
			]
		};

		// Valid: circle
		{
			const { textDoc, jsonDoc } = toDocument('{"kind": "circle", "radius": 5}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Valid: square
		{
			const { textDoc, jsonDoc } = toDocument('{"kind": "square", "side": 10}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Invalid: kind matches but property type wrong
		{
			const { textDoc, jsonDoc } = toDocument('{"kind": "circle", "radius": "not a number"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('discriminator optimization: no optimization when not all alternatives have const', function () {
		// Schema where not all alternatives have const discriminator
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'object',
					properties: {
						type: { const: 'a' },
						value: { type: 'string' }
					}
				},
				{
					type: 'object',
					properties: {
						type: { type: 'string' }, // Not const, just type
						value: { type: 'number' }
					}
				}
			]
		};

		// Should still work but without optimization
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "a", "value": "test"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		{
			const { textDoc, jsonDoc } = toDocument('{"type": "b", "value": 42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('discriminator optimization: empty object', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'object',
					properties: {
						type: { const: 'a' }
					}
				},
				{
					type: 'object',
					properties: {
						type: { const: 'b' }
					}
				}
			]
		};

		// Empty object should not crash
		{
			const { textDoc, jsonDoc } = toDocument('{}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			// Should have errors for not matching any oneOf
			assert.ok(semanticErrors!.length > 0);
		}
	});

	test('discriminator optimization: no properties in alternative', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'object',
					properties: {
						type: { const: 'a' }
					}
				},
				{
					type: 'object'
					// No properties defined
				}
			]
		};

		// Should not crash, optimization should not apply
		// Since one alternative has no properties, optimization won't be used
		// This matches multiple schemas (both alternatives), so oneOf fails
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "a"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assertInMessage(semanticErrors![0].message, 'multiple schemas');
		}
	});

	test('discriminator optimization: non-string discriminator value', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'object',
					properties: {
						type: { const: 'text' },
						value: { type: 'string' }
					}
				},
				{
					type: 'object',
					properties: {
						type: { const: 'number' },
						value: { type: 'number' }
					}
				}
			]
		};

		// Discriminator value is a number, not string - optimization should not apply
		{
			const { textDoc, jsonDoc } = toDocument('{"type": 123, "value": "test"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.ok(semanticErrors!.length > 0);
		}
	});

	test('discriminator optimization: array with const items - prefixItems', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'array',
					prefixItems: [
						{ const: 'cat' },
						{ type: 'string' }
					],
					items: false  // No additional items allowed
				},
				{
					type: 'array',
					prefixItems: [
						{ const: 'dog' },
						{ type: 'number' }
					],
					items: false  // No additional items allowed
				},
				{
					type: 'array',
					prefixItems: [
						{ const: 'bird' },
						{ type: 'boolean' }
					],
					items: false  // No additional items allowed
				}
			]
		};

		// Valid: cat array
		{
			const { textDoc, jsonDoc } = toDocument('["cat", "meow"]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Valid: dog array
		{
			const { textDoc, jsonDoc } = toDocument('["dog", 42]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Invalid: type matches cat but second element wrong type
		{
			const { textDoc, jsonDoc } = toDocument('["cat", 123]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			// With optimization, only the "cat" schema is tested
			// The second item should be a string, but is a number
			assert.strictEqual(semanticErrors!.length, 1);
			assertInMessage(semanticErrors![0].message, 'string');
		}

		// Invalid: unknown discriminator
		{
			const { textDoc, jsonDoc } = toDocument('["fish", "swim"]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.ok(semanticErrors!.length > 0);
		}
	});

	test('discriminator optimization: array with const items - items array', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'array',
					items: [
						{ const: 'type1' },
						{ type: 'string' }
					]
				},
				{
					type: 'array',
					items: [
						{ const: 'type2' },
						{ type: 'number' }
					]
				}
			]
		};

		// Valid: type1
		{
			const { textDoc, jsonDoc } = toDocument('["type1", "value"]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Valid: type2
		{
			const { textDoc, jsonDoc } = toDocument('["type2", 42]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('discriminator optimization: empty array', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'array',
					prefixItems: [
						{ const: 'a' }
					]
				},
				{
					type: 'array',
					prefixItems: [
						{ const: 'b' }
					]
				}
			]
		};

		// Empty array should not crash
		{
			const { textDoc, jsonDoc } = toDocument('[]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.ok(semanticErrors!.length > 0);
		}
	});

	test('discriminator optimization: array without item schemas', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'array',
					prefixItems: [
						{ const: 'a' }
					]
				},
				{
					type: 'array'
					// No items or prefixItems
				}
			]
		};

		// Should not crash
		// Since one alternative has no item schemas, optimization won't be used
		// Both alternatives match, so oneOf fails
		{
			const { textDoc, jsonDoc } = toDocument('["a"]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assertInMessage(semanticErrors![0].message, 'multiple schemas');
		}
	});

	test('discriminator optimization: array with non-string discriminator', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'array',
					prefixItems: [
						{ const: 'type1' },
						{ type: 'string' }
					]
				},
				{
					type: 'array',
					prefixItems: [
						{ const: 'type2' },
						{ type: 'string' }
					]
				}
			]
		};

		// First element is number, not string - optimization should not apply
		{
			const { textDoc, jsonDoc } = toDocument('[123, "value"]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.ok(semanticErrors!.length > 0);
		}
	});

	test('discriminator optimization: single alternative', function () {
		// With only one alternative, no optimization should be attempted
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'object',
					properties: {
						type: { const: 'only' },
						value: { type: 'string' }
					}
				}
			]
		};

		{
			const { textDoc, jsonDoc } = toDocument('{"type": "only", "value": "test"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		{
			const { textDoc, jsonDoc } = toDocument('{"type": "other", "value": "test"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.ok(semanticErrors!.length > 0);
		}
	});

	test('discriminator optimization: multiple const properties but not all alternatives covered', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'object',
					properties: {
						type: { const: 'a' },
						subtype: { const: 'x' },
						value: { type: 'string' }
					}
				},
				{
					type: 'object',
					properties: {
						type: { const: 'b' },
						// No subtype const
						value: { type: 'number' }
					}
				}
			]
		};

		// Only 'type' covers all alternatives, should use that
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "a", "subtype": "x", "value": "test"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		{
			const { textDoc, jsonDoc } = toDocument('{"type": "b", "value": 42}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('discriminator optimization: discriminator matches but validation fails', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'object',
					properties: {
						type: { const: 'person' },
						name: { type: 'string', minLength: 5 },
						age: { type: 'number', minimum: 18 }
					},
					required: ['name', 'age']
				},
				{
					type: 'object',
					properties: {
						type: { const: 'company' },
						name: { type: 'string' },
						employees: { type: 'number' }
					}
				}
			]
		};

		// Discriminator matches 'person' but validation fails (name too short)
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "person", "name": "Joe", "age": 25}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assertInMessage(semanticErrors![0].message, 'minimum length');
		}

		// Discriminator matches 'person' but validation fails (age too low)
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "person", "name": "Alice", "age": 15}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assertInMessage(semanticErrors![0].message, 'minimum');
		}

		// Discriminator matches 'person' but required property missing
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "person", "name": "Alice"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
			assertInMessage(semanticErrors![0].message, 'Missing property');
		}

		// Valid person
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "person", "name": "Alice", "age": 25}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Valid company
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "company", "name": "ACME", "employees": 100}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}
	});

	test('discriminator optimization: complex nested schema', function () {
		const schema: JSONSchema = {
			type: 'object',
			properties: {
				data: {
					oneOf: [
						{
							type: 'object',
							properties: {
								kind: { const: 'text' },
								content: { type: 'string' }
							}
						},
						{
							type: 'object',
							properties: {
								kind: { const: 'number' },
								content: { type: 'number' }
							}
						}
					]
				}
			}
		};

		// Valid nested with discrimination
		{
			const { textDoc, jsonDoc } = toDocument('{"data": {"kind": "text", "content": "hello"}}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Invalid nested - discriminator matches but type wrong
		{
			const { textDoc, jsonDoc } = toDocument('{"data": {"kind": "text", "content": 123}}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('discriminator optimization: array index discriminator at different positions', function () {
		// Test discriminator at index 1 instead of 0
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'array',
					prefixItems: [
						{ type: 'number' },
						{ const: 'typeA' },
						{ type: 'string' }
					],
					items: false  // No additional items allowed
				},
				{
					type: 'array',
					prefixItems: [
						{ type: 'number' },
						{ const: 'typeB' },
						{ type: 'boolean' }
					],
					items: false  // No additional items allowed
				}
			]
		};

		// Valid: typeA
		{
			const { textDoc, jsonDoc } = toDocument('[42, "typeA", "hello"]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Valid: typeB
		{
			const { textDoc, jsonDoc } = toDocument('[42, "typeB", true]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Invalid: discriminator matches typeA but third element wrong type
		{
			const { textDoc, jsonDoc } = toDocument('[42, "typeA", true]');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12);
			// With optimization, typeA schema is correctly selected
			// The third element should be a string but is boolean
			assert.strictEqual(semanticErrors!.length, 1);
			assertInMessage(semanticErrors![0].message, 'string');
		}
	});

	test('discriminator optimization: discriminator value present but no matching alternative', function () {
		const schema: JSONSchema = {
			oneOf: [
				{
					type: 'object',
					properties: {
						type: { const: 'a' },
						value: { type: 'string' }
					}
				},
				{
					type: 'object',
					properties: {
						type: { const: 'b' },
						value: { type: 'number' }
					}
				}
			]
		};

		// Discriminator value 'c' doesn't match any alternative
		{
			const { textDoc, jsonDoc } = toDocument('{"type": "c", "value": "test"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema);
			// Should fall back to testing all alternatives
			assert.ok(semanticErrors!.length > 0);
		}
	});

	test('self-referencing schema with anyOf and deep nesting (exploding complexity test)', async function () {
		// Schema with discriminator and self-references
		const schema: JSONSchema = {
			"$schema": "http://json-schema.org/draft-07/schema#",
			"anyOf": [
				{
					"type": "object",
					"properties": {
						"type": {
							"title": "literal",
							"type": "string",
							"const": "literal"
						},
						"value": {
							"type": "string"
						}
					},
					"required": ["type"],
					"additionalProperties": false
				},
				{
					"type": "object",
					"properties": {
						"type": {
							"title": "group",
							"type": "string",
							"const": "group"
						},
						"children": {
							"minItems": 2,
							"type": "array",
							"items": {
								"$ref": "#"
							}
						}
					},
					"required": ["type", "children"],
					"additionalProperties": false
				},
				{
					"type": "object",
					"properties": {
						"type": {
							"title": "sequence",
							"type": "string",
							"const": "sequence"
						},
						"children": {
							"minItems": 2,
							"type": "array",
							"items": {
								"$ref": "#"
							}
						}
					},
					"required": ["type", "children"],
					"additionalProperties": false
				},
				{
					"type": "object",
					"properties": {
						"type": {
							"title": "wrapper",
							"type": "string",
							"const": "wrapper"
						},
						"children": {
							"type": "array",
							"items": [
								{
									"$ref": "#"
								}
							],
							"minItems": 1,
							"maxItems": 1
						}
					},
					"required": ["type", "children"],
					"additionalProperties": false
				}
			]
		};

		// Create a deeply nested JSON (100 levels of "wrapper" operations)
		let deepJson: any = { "type": "literal", "value": "test" };
		for (let i = 0; i < 100; i++) {
			deepJson = { "type": "wrapper", "children": [deepJson] };
		}
		const jsonString = JSON.stringify(deepJson);

		const { textDoc, jsonDoc } = toDocument(jsonString);

		const ls = getLanguageService({});
		ls.configure({ schemas: [{ fileMatch: ["*.json"], uri: "http://myschemastore/explode", schema }] });

		let res = await ls.doValidation(textDoc, jsonDoc, undefined, schema);
		assert.strictEqual(res.length, 0);
	});

	test('Validation should not take exponential time for recursive schemas with enum discriminators', async function() {
		const schema: JSONSchema = {
			$id: "http://example.com/schema",
			definitions: {
				rule: {
					anyOf: [
						{ type: "object", properties: { type: { enum: ["A"] }, content: { $ref: "#/definitions/rule" } } },
						{ type: "object", properties: { type: { enum: ["B"] }, content: { $ref: "#/definitions/rule" } } },
						{ type: "object", properties: { type: { enum: ["C"] }, content: { $ref: "#/definitions/rule" } } }
					]
				}
			},
			$ref: "#/definitions/rule"
		};

		// {"content": {"content": {"content": ... }}}
		let nested = '{"type": "A"}';
		for (let i = 0; i < 14; i++) {
			nested = `{"type": "A", "content": ${nested}}`;
		}

		const { textDoc, jsonDoc } = toDocument(nested);
		const ls = getLanguageService({});
		ls.configure({ schemas: [{ fileMatch: ["*.json"], uri: "http://example.com/schema", schema }] });

		const startTime = Date.now();
		await ls.doValidation(textDoc, jsonDoc, undefined, schema);
		const endTime = Date.now();

		// Validation should finish well under 10ms. Before the `enum` optimization,
		// this produced 4.7 million branch iterations and took nearly 5,000ms.
		assert.ok(endTime - startTime < 100, "Validation took too long! Exponential scaling detected.");
	});

	test('grouped alternatives do not revalidate nested expressions (#92)', async function () {
		const operation = (name: string): JSONSchema => ({
			type: 'array',
			items: [{ const: name }],
			additionalItems: { $ref: '#' }
		});
		const schema: JSONSchema = {
			$schema: 'http://json-schema.org/draft-07/schema#',
			oneOf: [
				{ oneOf: [operation('and'), operation('or')] },
				{ anyOf: [operation('sum'), operation('product')] }
			]
		};

		// Count visits to the innermost operator instead of relying on a timing threshold.
		const countReads = async (text: string) => {
			const { textDoc, jsonDoc } = toDocument(text);
			const leaf = jsonDoc.getNodeFromOffset(text.indexOf('sum'))!;
			const value = leaf.value;
			let reads = 0;
			Object.defineProperty(leaf, 'value', {
				get() {
					reads++;
					return value;
				}
			});

			const ls = getLanguageService({});
			assert.deepStrictEqual(await ls.doValidation(textDoc, jsonDoc, undefined, schema), []);
			const validation = reads;
			reads = 0;
			const matches = await ls.getMatchingSchemas(textDoc, jsonDoc, schema);
			assert.ok(matches.some(match => match.node === leaf && match.schema.const === 'sum'));
			return { validation, matching: reads };
		};

		const single = await countReads('["sum"]');
		const nested = await countReads('["and", ["or", ["and", ["or", ["sum"]]]]]');
		assert.deepStrictEqual(nested, single);
	});

	test('grouped discriminators preserve the original oneOf and anyOf boundaries', function () {
		const tag = (name: string): JSONSchema => ({ properties: { kind: { const: name } } });
		const schema: JSONSchema = {
			oneOf: [
				{ anyOf: [tag('a'), { properties: { kind: { enum: ['a', 'b'] } } }], required: ['value'] },
				{ oneOf: [tag('b'), tag('c')] }
			]
		};

		assert.deepStrictEqual(validate('{"kind":"a","value":1}', schema), []);
		assert.ok(validate('{"kind":"a"}', schema)!.length > 0);
		assert.ok(validate('{"kind":"b","value":1}', schema)!.length > 0);
		assert.deepStrictEqual(validate('{"kind":"c"}', schema), []);
		assert.ok(validate('{"kind":"unknown"}', schema)!.length > 0);
	});

	test('grouped alternatives use the same value as object validation for duplicate keys', function () {
		const group = (kind: string): JSONSchema => ({ anyOf: [{ properties: { kind: { const: kind } } }] });
		const schema: JSONSchema = { oneOf: [group('a'), group('b')] };
		// Duplicate keys already produce a syntax warning. The last value is valid.
		assert.deepStrictEqual(validate('{"kind":"a","kind":"b"}', schema), []);
	});

	test('grouped alternatives without a shared discriminator remain eligible', function () {
		const schema: JSONSchema = {
			oneOf: [
				{ anyOf: [{ properties: { kind: { const: 'a' } } }] },
				{ anyOf: [{ properties: { kind: { const: 'b' } } }, { required: ['value'] }] }
			]
		};
		assert.ok(validate('{"kind":"a","value":1}', schema)!.length > 0);
	});

	test('grouped alternatives ignore tuple keywords from other drafts', function () {
		const group = (name: string): JSONSchema => ({ anyOf: [{ prefixItems: [{ const: name }] }] });
		const schema: JSONSchema = { oneOf: [group('a'), group('b')] };
		const { textDoc, jsonDoc } = toDocument('["a"]');
		assert.deepStrictEqual(validate2(jsonDoc, textDoc, schema, SchemaDraft.v2020_12), []);
		// Both groups match in draft-07, where prefixItems has no effect.
		assertInMessage(validate2(jsonDoc, textDoc, schema, SchemaDraft.v7)![0].message, 'multiple schemas');
	});

	test('grouped alternatives ignore discriminators disabled by the vocabulary', function () {
		const group = (name: string): JSONSchema => ({ anyOf: [{ properties: { kind: { const: name } } }] });
		const schema: JSONSchema = { oneOf: [group('a'), group('b')] };
		const { textDoc, jsonDoc } = toDocument('{"kind":"a"}');
		const vocabularies = new Map([['https://json-schema.org/draft/2020-12/vocab/applicator', true]]);
		const errors = jsonDoc.validate(textDoc, schema, undefined, SchemaDraft.v2020_12, vocabularies);
		assertInMessage(errors![0].message, 'multiple schemas');
	});

	test('$recursiveRef without $recursiveAnchor works like $ref', function () {
		// $recursiveRef without $recursiveAnchor should behave like a regular $ref
		const schema: JSONSchema = {
			$schema: 'https://json-schema.org/draft/2019-09/schema',
			$id: 'https://example.com/tree',
			type: 'object',
			properties: {
				name: { type: 'string' },
				children: {
					type: 'array',
					items: { $recursiveRef: '#' }
				}
			},
			required: ['name']
		};

		// Valid tree
		{
			const { textDoc, jsonDoc } = toDocument('{"name": "root", "children": [{"name": "child1"}, {"name": "child2"}]}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Invalid - missing name in nested child
		{
			const { textDoc, jsonDoc } = toDocument('{"name": "root", "children": [{"children": []}]}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
			assertInMessage(semanticErrors![0].message, 'name');
		}

		// Invalid - wrong type for name
		{
			const { textDoc, jsonDoc } = toDocument('{"name": "root", "children": [{"name": 123}]}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('$recursiveRef with $recursiveAnchor for extensible schemas', function () {
		// This is the main use case for $recursiveRef - allowing extension of recursive schemas
		// The base schema defines a tree structure
		const baseSchema: JSONSchema = {
			$schema: 'https://json-schema.org/draft/2019-09/schema',
			$id: 'https://example.com/base-tree',
			$recursiveAnchor: true,
			type: 'object',
			properties: {
				value: { type: 'string' },
				children: {
					type: 'array',
					items: { $recursiveRef: '#' }
				}
			},
			required: ['value']
		};

		// Valid tree with base schema
		{
			const { textDoc, jsonDoc } = toDocument('{"value": "root", "children": [{"value": "child"}]}');
			const semanticErrors = validate2(jsonDoc, textDoc, baseSchema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0);
		}

		// Invalid - missing required 'value' in nested node
		{
			const { textDoc, jsonDoc } = toDocument('{"value": "root", "children": [{"children": []}]}');
			const semanticErrors = validate2(jsonDoc, textDoc, baseSchema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1);
		}
	});

	test('$recursiveRef with deeply nested data', function () {
		const schema: JSONSchema = {
			$schema: 'https://json-schema.org/draft/2019-09/schema',
			$id: 'https://example.com/deep-tree',
			$recursiveAnchor: true,
			type: 'object',
			properties: {
				name: { type: 'string' },
				child: { $recursiveRef: '#' }
			},
			required: ['name']
		};

		// Create a deeply nested structure
		let deepJson: any = { name: 'leaf' };
		for (let i = 0; i < 10; i++) {
			deepJson = { name: `level-${i}`, child: deepJson };
		}

		{
			const { textDoc, jsonDoc } = toDocument(JSON.stringify(deepJson));
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0, 'Deeply nested valid structure should pass');
		}

		// Now make the deepest node invalid
		let invalidDeepJson: any = { notName: 'missing-name' };
		for (let i = 0; i < 10; i++) {
			invalidDeepJson = { name: `level-${i}`, child: invalidDeepJson };
		}

		{
			const { textDoc, jsonDoc } = toDocument(JSON.stringify(invalidDeepJson));
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1, 'Deeply nested invalid structure should fail');
		}
	});

	test('dependentSchemas marks properties as evaluated for unevaluatedProperties', function () {
		// This tests that dependentSchemas properly integrates with unevaluatedProperties
		const schema: JSONSchema = {
			$schema: 'https://json-schema.org/draft/2019-09/schema',
			type: 'object',
			properties: {
				foo: { type: 'string' }
			},
			dependentSchemas: {
				foo: {
					properties: {
						bar: { type: 'string' }
					}
				}
			},
			unevaluatedProperties: false
		};

		// foo present, bar should be allowed because of dependentSchemas
		{
			const { textDoc, jsonDoc } = toDocument('{"foo": "a", "bar": "b"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 0, 'bar should be evaluated via dependentSchemas');
		}

		// foo not present, bar should be unevaluated and cause an error
		{
			const { textDoc, jsonDoc } = toDocument('{"bar": "b"}');
			const semanticErrors = validate2(jsonDoc, textDoc, schema, SchemaDraft.v2019_09);
			assert.strictEqual(semanticErrors!.length, 1, 'bar should be unevaluated when foo is absent');
		}
	});

});
