import {readFileSync} from 'node:fs';
import {createServer, type Server, type ServerResponse} from 'node:http';

const PAGE = readFileSync(new URL('./page.html', import.meta.url));
const FIRST_PORT = 4870;

export type Answer = 'allow' | 'deny' | 'computer';
export type Ask = {id: number; tool: string; about: string; detail: string; canAllow: boolean};

export type Desk = {
	port: number;
	screens(): number;
	show(state: object): void;
	ask(ask: Omit<Ask, 'id'>, waitMs: number): Promise<Answer>;
	close(): void;
};

// Everything lives under a secret path, so only a device that scanned the code can see or answer anything.
export async function openDesk(token: string, onScreens: (count: number) => void): Promise<Desk> {
	const screens = new Set<ServerResponse>();
	const waiting = new Map<number, {ask: Ask; settle: (answer: Answer) => void}>();
	let state: object = {};
	let nextId = 1;
	const message = (): string => `data: ${JSON.stringify({...state, ask: [...waiting.values()][0]?.ask ?? null})}\n\n`;
	const send = (): void => screens.forEach(screen => void screen.write(message()));

	const server: Server = createServer((request, response) => {
		response.setHeader('Cache-Control', 'no-store');
		response.setHeader('Referrer-Policy', 'no-referrer');
		response.setHeader('X-Frame-Options', 'DENY');
		const route = request.url?.startsWith(`/${token}/`) ? request.url.slice(token.length + 2) : undefined;
		if (route === '' && request.method === 'GET')
			return void response.setHeader('Content-Type', 'text/html; charset=utf-8').end(PAGE);
		if (route === 'events' && request.method === 'GET') {
			response.writeHead(200, {'Content-Type': 'text/event-stream'}).write(message());
			screens.add(response);
			onScreens(screens.size);
			response.on('close', () => {
				screens.delete(response);
				onScreens(screens.size);
				// Nobody is left to answer, so the computer should ask now.
				if (!screens.size) waiting.forEach(({settle}) => settle('computer'));
			});
			return;
		}
		const answer = /^answer\/(\d+)\/(allow|deny|computer)$/.exec(route ?? '');
		const asked = answer && waiting.get(Number(answer[1]));
		if (asked && request.method === 'POST' && (answer[2] !== 'allow' || asked.ask.canAllow)) {
			asked.settle(answer[2] as Answer);
			return void response.writeHead(204).end();
		}
		response.writeHead(404).end();
	});

	const port = await new Promise<number>((resolve, reject) => {
		let next = FIRST_PORT;
		server.on('error', error => (++next < FIRST_PORT + 10 ? server.listen(next) : reject(error)));
		server.on('listening', () => resolve(next));
		server.listen(next);
	});
	server.unref();
	// Keeps phones from dropping a quiet connection.
	const beat = setInterval(() => screens.forEach(screen => void screen.write(':\n\n')), 15_000);
	beat.unref();

	return {
		port,
		screens: () => screens.size,
		show: next => {
			state = next;
			send();
		},
		ask: (ask, waitMs) =>
			new Promise(resolve => {
				if (!screens.size) return resolve('computer');
				const id = nextId++;
				const timer = setTimeout(() => settle('computer'), waitMs);
				const settle = (answer: Answer): void => {
					clearTimeout(timer);
					waiting.delete(id);
					resolve(answer);
					send();
				};
				waiting.set(id, {ask: {...ask, id}, settle});
				send();
			}),
		close: () => {
			clearInterval(beat);
			waiting.forEach(({settle}) => settle('computer'));
			server.close();
			// Phones keep connections open, and an ended link must stop at once.
			server.closeAllConnections();
		},
	};
}
