import {randomBytes} from 'node:crypto';
import {networkInterfaces} from 'node:os';
import {basename} from 'node:path';
import type {ModApi} from '@commandcode/harness';
import {drawQr} from './qr.ts';
import {openDesk, type Desk} from './server.ts';

const WAIT_MS = 30_000;
const DETAIL_LIMIT = 4000;

export function localAddress(list = networkInterfaces()): string | undefined {
	const found = Object.entries(list).flatMap(([name, addresses]) =>
		(addresses ?? [])
			.filter(({family, internal, netmask}) => family === 'IPv4' && !internal && netmask !== '255.255.255.255')
			.map(({address}) => ({name, address})),
	);
	// Virtual machine and container networks cannot be reached from a phone.
	return (found.find(({name}) => /^(en|eth|wl)/.test(name)) ?? found[0])?.address;
}

// What the person has to see in full before they can say yes.
export function describe({description, ...input}: Record<string, unknown>): {about: string; detail: string; isComplete: boolean} {
	const text = typeof input.command === 'string' && Object.keys(input).length === 1 ? input.command : JSON.stringify(input, null, 2);
	return {about: typeof description === 'string' ? description.slice(0, 200) : '', detail: text.slice(0, DETAIL_LIMIT), isComplete: text.length <= DETAIL_LIMIT};
}

export default function (cmd: ModApi): void {
	let desk: Desk | undefined;
	let link = '';
	const view = {
		project: basename(process.cwd()),
		state: 'idle' as 'idle' | 'working' | 'done' | 'stopped',
		step: '',
		reply: '',
		steps: [] as string[],
		tokens: 0,
		startedAt: 0,
		endedAt: 0,
	};

	const labels = new Map<string, string>();

	const update = (): void =>
		desk?.show({
			project: view.project,
			state: view.state,
			step: view.step,
			reply: view.reply,
			steps: view.steps,
			tokens: view.tokens,
			// The phone's clock may be wrong, so it gets a duration, not a time.
			elapsedMs: view.startedAt ? (view.endedAt || Date.now()) - view.startedAt : 0,
			model: cmd.getModel() ?? '',
			context: cmd.getContextUsage()?.percent ?? null,
		});
	const showStatus = (): void => {
		const count = desk?.screens() ?? 0;
		cmd.ui.setStatus(desk ? (count ? `Desk ✓ ${count} screen${count > 1 ? 's' : ''}` : 'Desk: scan the code') : null);
	};
	const stop = (): void => {
		desk?.close();
		desk = undefined;
		cmd.ui.closePane('desk');
		showStatus();
	};

	cmd.on('run_start', () => {
		labels.clear();
		Object.assign(view, {state: 'working', step: 'Thinking', reply: '', steps: [], tokens: 0, startedAt: Date.now(), endedAt: 0});
		update();
	});
	cmd.on('tool_queued', ({toolCallId, input}) => {
		const {about, detail} = describe((input ?? {}) as Record<string, unknown>);
		labels.set(toolCallId, about || (detail.startsWith('{') ? '' : detail));
	});
	cmd.on('tool_running', ({toolCallId, toolName, description}) => {
		if (view.step !== 'Thinking') view.steps = [view.step, ...view.steps].slice(0, 4);
		view.step = (description || labels.get(toolCallId) || toolName).slice(0, 160);
		update();
	});
	cmd.on('turn_end', ({usage}) => {
		view.tokens += usage.inputTokens + usage.outputTokens;
		update();
	});
	cmd.on('message_end', ({content}) => {
		const text = content.map(part => (part.type === 'text' ? part.text : '')).join('').trim();
		if (text) view.reply = text.slice(0, 280);
	});
	cmd.on('run_end', ({result}) => {
		view.state = result.stopReason === 'end_turn' || result.stopReason === 'stop_hook' ? 'done' : 'stopped';
		view.endedAt = Date.now();
		update();
	});
	cmd.on('run_error', ({error}) => {
		Object.assign(view, {state: 'stopped', reply: error.message.slice(0, 280), endedAt: Date.now()});
		update();
	});

	cmd.hooks({
		onSessionEnd: stop,
		onPermissionRequest: async ({toolName, input, description, isSafetyPrompt}) => {
			if (!desk?.screens()) return undefined;
			const {about, detail, isComplete} = describe(input);
			cmd.ui.setStatus(`Asking on your desk screen, then here in ${WAIT_MS / 1000}s`);
			const answer = await desk.ask(
				{tool: toolName, about: description || about, detail, canAllow: isComplete && !isSafetyPrompt},
				WAIT_MS,
			);
			showStatus();
			return answer === 'computer' ? undefined : answer;
		},
	});

	cmd.ui.pane({
		id: 'desk',
		title: 'Desk screen',
		render: () => (link ? [...drawQr(link), '', 'Scan with your old phone or tablet, on the same Wi-Fi.', link] : []),
	});

	cmd.addCommand({
		name: 'desk',
		description: 'Turn an old phone or tablet into a live screen for this session',
		argumentHint: '[off]',
		handler: async ({args}) => {
			if (args.trim() === 'off') {
				stop();
				await cmd.store.delete('token');
				return {message: 'Desk screen is off, and the old link no longer works.'};
			}
			try {
				if (!desk) {
					const address = localAddress();
					if (!address) return {message: 'This computer is not on a network. Connect to Wi-Fi, then type /desk.'};
					// Kept, so a phone that saved the link works next time too.
					const token = cmd.store.get<string>('token') ?? randomBytes(16).toString('base64url');
					await cmd.store.set('token', token);
					desk = await openDesk(token, count => {
						if (count) cmd.ui.closePane('desk');
						showStatus();
					});
					link = `http://${address}:${desk.port}/${token}/`;
					update();
				}
				showStatus();
				cmd.ui.openPane('desk');
				return {message: `Open this on your phone: ${link}\nAnyone with the link on your Wi-Fi can see this session and answer its requests. Type /desk off to end it.`};
			} catch (error) {
				return {message: `The desk screen did not start: ${(error as Error).message}`};
			}
		},
	});
}
