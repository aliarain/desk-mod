// A QR code for one short link. Always version 4, level L, mask 0, which holds up to 78 characters.
const SIZE = 33;
const DATA = 80;
const CHECK = 20;
const FORMAT = 0b111011111000100;

function multiply(a: number, b: number): number {
	let result = 0;
	for (; b; b >>= 1, a = (a << 1) ^ (a & 128 ? 0x11d : 0)) if (b & 1) result ^= a;
	return result;
}

function checkBytes(data: readonly number[]): number[] {
	let generator = [1];
	for (let i = 0, root = 1; i < CHECK; i++, root = multiply(root, 2))
		generator = [...generator, 0].map((value, at) => value ^ (at ? multiply(generator[at - 1], root) : 0));
	const rest = [...data, ...Array(CHECK).fill(0)];
	for (let i = 0; i < data.length; i++) {
		const factor = rest[i];
		generator.forEach((value, at) => (rest[i + at] ^= multiply(value, factor)));
	}
	return rest.slice(data.length);
}

// Returns rows of cells, true for dark.
export function qr(text: string): boolean[][] {
	const bytes = [...new TextEncoder().encode(text)];
	if (bytes.length > 78) throw new Error('the link is too long for a QR code');
	const header = [4, bytes.length >> 4, bytes.length & 15, ...bytes.flatMap(byte => [byte >> 4, byte & 15]), 0];
	const data = Array.from({length: header.length / 2}, (_, i) => (header[i * 2] << 4) | header[i * 2 + 1]);
	for (let i = 0; data.length < DATA; i++) data.push(i % 2 ? 0x11 : 0xec);
	const bits = [...data, ...checkBytes(data)].flatMap(byte => Array.from({length: 8}, (_, i) => (byte >> (7 - i)) & 1));

	const cells: (boolean | undefined)[][] = Array.from({length: SIZE}, () => Array(SIZE).fill(undefined));
	const square = (row: number, column: number, radius: number, isDark: (distance: number) => boolean): void => {
		for (let y = -radius; y <= radius; y++)
			for (let x = -radius; x <= radius; x++)
				if (cells[row + y] && column + x >= 0 && column + x < SIZE)
					cells[row + y][column + x] = isDark(Math.max(Math.abs(x), Math.abs(y)));
	};
	for (const [row, column] of [[3, 3], [3, SIZE - 4], [SIZE - 4, 3]]) square(row, column, 4, distance => distance < 2 || distance === 3);
	square(26, 26, 2, distance => distance !== 1);
	for (let i = 8; i < SIZE - 8; i++) cells[6][i] = cells[i][6] = i % 2 === 0;
	for (let i = 0; i < 15; i++) {
		const bit = ((FORMAT >> i) & 1) === 1;
		cells[i < 6 ? i : i < 8 ? i + 1 : SIZE - 15 + i][8] = bit;
		cells[8][i < 8 ? SIZE - 1 - i : i < 9 ? 7 : 14 - i] = bit;
	}
	cells[SIZE - 8][8] = true;

	let at = 0;
	for (let right = SIZE - 1, isUp = true; right > 0; right -= 2, isUp = !isUp) {
		if (right === 6) right--;
		for (let step = 0; step < SIZE; step++) {
			const row = isUp ? SIZE - 1 - step : step;
			for (const column of [right, right - 1])
				if (cells[row][column] === undefined) cells[row][column] = ((bits[at++] ?? 0) === 1) !== ((row + column) % 2 === 0);
		}
	}
	return cells as boolean[][];
}

// Light cells are drawn, so it scans on a dark terminal. Two rows share one line.
export function drawQr(text: string): string[] {
	const cells = qr(text);
	const isLight = (row: number, column: number): boolean => !cells[row]?.[column];
	return Array.from({length: (SIZE + 5) / 2}, (_, line) =>
		Array.from({length: SIZE + 4}, (_, x) => {
			const top = isLight(line * 2 - 2, x - 2);
			const bottom = isLight(line * 2 - 1, x - 2);
			return top ? (bottom ? '█' : '▀') : bottom ? '▄' : ' ';
		}).join(''),
	);
}
