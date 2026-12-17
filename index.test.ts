import assert from 'node:assert/strict';
import {test} from 'node:test';
import mod, {describe, localAddress} from './index.ts';
import {qr} from './qr.ts';
import {openDesk, type Desk} from './server.ts';

// Stands in for a phone: opens the live feed and keeps the latest view.
async function phone(base: string) {
	const abort = new AbortController();
	const response = await fetch(`${base}events`, {signal: abort.signal});
	const views: any[] = [];
	(async () => {
		for await (const chunk of response.body!.pipeThrough(new TextDecoderStream()) as any)
			for (const line of chunk.split('\n')) if (line.startsWith('data: ')) views.push(JSON.parse(line.slice(6)));
	})().catch(() => {});
	const until = async (check: (view: any) => boolean): Promise<any> => {
		for (let i = 0; i < 200; i++) {
			const found = views.findLast(check);
			if (found) return found;
			await new Promise(resolve => setTimeout(resolve, 10));
		}
		throw new Error(`never shown; last view was ${JSON.stringify(views.at(-1))}`);
	};
	return {until, leave: () => abort.abort(), tap: (id: number, answer: string) => fetch(`${base}answer/${id}/${answer}`, {method: 'POST'})};
}

const request = {tool: 'shell_command', about: 'Run tests', detail: 'npm test', canAllow: true};

async function withDesk(run: (desk: Desk, base: string) => Promise<void>): Promise<void> {
	const desk = await openDesk('secret', () => {});
	try {
		await run(desk, `http://127.0.0.1:${desk.port}/secret/`);
	} finally {
		desk.close();
		// Lets the test client drop its old connection before the port is used again.
		await new Promise(resolve => setTimeout(resolve, 50));
	}
}

test('without the secret link there is nothing to see or answer', () =>
	withDesk(async (desk, base) => {
		const root = new URL('/', base).href;
		for (const path of ['', 'secre/', 'events', 'wrong/events']) assert.equal((await fetch(root + path)).status, 404);
		assert.match(await (await fetch(base)).text(), /<title>Desk/);
		const screen = await phone(base);
		const answer = desk.ask(request, 2000);
		const {ask} = await screen.until(view => view.ask);
		assert.equal((await fetch(`${root}wrong/answer/${ask.id}/allow`, {method: 'POST'})).status, 404);
		assert.equal((await fetch(`${base}answer/${ask.id}/allow`)).status, 404, 'opening a link must not approve');
		await screen.tap(ask.id, 'deny');
		assert.equal(await answer, 'deny');
		assert.equal((await screen.tap(ask.id, 'allow')).status, 404, 'an answer counts once');
		screen.leave();
	}));

test('what cannot be allowed from the phone is refused by the server, not only hidden', () =>
	withDesk(async (desk, base) => {
		const screen = await phone(base);
		const answer = desk.ask({...request, canAllow: false}, 300);
		const {ask} = await screen.until(view => view.ask);
		assert.equal((await screen.tap(ask.id, 'allow')).status, 404);
		assert.equal(await answer, 'computer', 'it goes back to the computer when time is up');
		screen.leave();
	}));

test('the computer asks at once when no phone is there, or the phone leaves', () =>
	withDesk(async (desk, base) => {
		assert.equal(await desk.ask(request, 60_000), 'computer');
		const screen = await phone(base);
		const answer = desk.ask(request, 60_000);
		await screen.until(view => view.ask);
		screen.leave();
		assert.equal(await answer, 'computer');
	}));

test('a request too long to read in full cannot be allowed', () => {
	assert.deepEqual(describe({command: 'ls', description: 'List files'}), {about: 'List files', detail: 'ls', isComplete: true});
	assert.equal(describe({command: 'x'.repeat(5000)}).isComplete, false);
	assert.match(describe({command: 'ls', cwd: '/etc'}).detail, /\/etc/, 'nothing is left out');
});

test('the address is one a phone can reach', () => {
	const at = (address: string, internal = false) => [{family: 'IPv4', internal, netmask: '255.255.255.0', address}] as any;
	assert.equal(localAddress({lo0: at('127.0.0.1', true), bridge100: at('10.0.0.1'), en0: at('192.168.1.5')}), '192.168.1.5');
	assert.equal(localAddress({lo0: at('127.0.0.1', true)}), undefined);
});

test('the QR code refuses a link it cannot hold', () => {
	assert.equal(qr('http://192.168.100.200:4870/abcdefghijklmnopqrstuv/').length, 33);
	assert.throws(() => qr('x'.repeat(79)), /too long/);
});

test('/desk shows the run on the phone, takes its answer, and off ends the link', async () => {
	const on: Record<string, (event: any) => void> = {};
	const stored = new Map<string, unknown>();
	let hooks: any;
	let command: any;
	mod({
		on: (name: string, handler: any) => (on[name] = handler),
		hooks: (value: any) => (hooks = value),
		addCommand: (value: any) => (command = value),
		getModel: () => 'test-model',
		getContextUsage: () => ({percent: 12}),
		store: {get: (key: string) => stored.get(key), set: async (key: string, value: unknown) => void stored.set(key, value), delete: async (key: string) => void stored.delete(key)},
		ui: {setStatus() {}, pane() {}, openPane() {}, closePane() {}},
	} as any);
	const ask = {toolName: 'shell_command', input: {command: 'npm test'}, description: 'Run tests', isSafetyPrompt: false};
	assert.equal(await hooks.onPermissionRequest(ask), undefined, 'off means it never gets in the way');

	const {message} = await command.handler({args: ''});
	const url = /http:\S+/.exec(message)?.[0];
	if (!url) return assert.match(message, /not on a network/);
	const base = url.replace(/\/\/[\d.]+/, '//127.0.0.1');
	const screen = await phone(base);
	on.run_start({});
	on.tool_running({toolName: 'read_file', description: 'Reading index.ts'});
	on.tool_queued({toolCallId: 'b', input: {command: 'npm test', description: 'Running tests'}});
	on.tool_running({toolCallId: 'b', toolName: 'shell_command', description: null});
	on.turn_end({usage: {inputTokens: 900, outputTokens: 100}});
	const working = await screen.until(view => view.tokens === 1000);
	assert.equal(working.step, 'Running tests');
	assert.deepEqual(working.steps, ['Reading index.ts']);

	const allowed = hooks.onPermissionRequest(ask);
	await screen.tap((await screen.until(view => view.ask)).ask.id, 'allow');
	assert.equal(await allowed, 'allow');

	on.message_end({content: [{type: 'text', text: 'All tests pass.'}]});
	on.run_end({result: {stopReason: 'end_turn'}});
	assert.equal((await screen.until(view => view.state === 'done')).reply, 'All tests pass.');

	await command.handler({args: 'off'});
	await assert.rejects(fetch(base));
	assert.equal(stored.size, 0);
});
