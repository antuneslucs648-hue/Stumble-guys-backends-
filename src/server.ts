import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import websocket from '@fastify/websocket';
import type { WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';

const app = Fastify({ logger: true });
const PORT = Number(process.env.PORT ?? 3000);
const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-only-secret';

type Player = { id: string; username: string; socket?: WebSocket };
type Room = { id: string; hostId: string; maxPlayers: number; status: 'waiting' | 'playing'; players: Map<string, Player> };
type CosmeticType = 'skin' | 'footstep' | 'emote' | 'animation';
type Cosmetic = { id: string; type: CosmeticType; name: string; rarity: 'common' | 'rare' | 'epic'; color: string; symbol: string };
type Equipped = { skin: string; footstep: string; emote: string; animation: string };

const users = new Map<string, { id: string; username: string; password: string }>();
const rooms = new Map<string, Room>();
const equippedByUser = new Map<string, Equipped>();
const cosmetics: Cosmetic[] = [
  { id: 'skin-neon', type: 'skin', name: 'Néon Pulse', rarity: 'rare', color: '#7C3AED', symbol: '✦' },
  { id: 'skin-solar', type: 'skin', name: 'Solaris', rarity: 'epic', color: '#F97316', symbol: '☀' },
  { id: 'skin-mint', type: 'skin', name: 'Menta Pop', rarity: 'common', color: '#10B981', symbol: '●' },
  { id: 'footstep-cyan', type: 'footstep', name: 'Rastro Ciano', rarity: 'rare', color: '#22D3EE', symbol: '≈' },
  { id: 'footstep-star', type: 'footstep', name: 'Poeira Estelar', rarity: 'epic', color: '#FBBF24', symbol: '✧' },
  { id: 'footstep-pink', type: 'footstep', name: 'Faísca Rosa', rarity: 'common', color: '#FB7185', symbol: '⋆' },
  { id: 'emote-wave', type: 'emote', name: 'Aceno', rarity: 'common', color: '#60A5FA', symbol: '👋' },
  { id: 'emote-dance', type: 'emote', name: 'Dança Pixel', rarity: 'rare', color: '#A78BFA', symbol: '♫' },
  { id: 'emote-boom', type: 'emote', name: 'Comemoração', rarity: 'epic', color: '#F43F5E', symbol: '★' },
  { id: 'animation-sprint', type: 'animation', name: 'Corrida Turbo', rarity: 'rare', color: '#38BDF8', symbol: '➜' },
  { id: 'animation-bounce', type: 'animation', name: 'Salto Elástico', rarity: 'common', color: '#4ADE80', symbol: '↟' },
  { id: 'animation-glitch', type: 'animation', name: 'Glitch Step', rarity: 'epic', color: '#E879F9', symbol: '⌁' }
];
const versions = [
  { version: '0.33', protocol: 1, enabled: true },
  { version: '0.50', protocol: 2, enabled: true },
  { version: '0.75', protocol: 3, enabled: true },
  { version: '0.82', protocol: 4, enabled: true }
];

await app.register(cors, { origin: true });
await app.register(jwt, { secret: JWT_SECRET });
await app.register(websocket);

function publicUser(user: { id: string; username: string }) {
  return { id: user.id, username: user.username };
}

function broadcast(room: Room, message: unknown) {
  const payload = JSON.stringify(message);
  for (const player of room.players.values()) {
    if (player.socket?.readyState === 1) player.socket.send(payload);
  }
}

app.get('/health', async () => ({ ok: true, service: 'party-game-backend', time: new Date().toISOString() }));
app.get('/versions', async () => ({ versions }));
app.get('/cosmetics', async () => ({ cosmetics }));

app.post<{ Body: { username?: string; password?: string } }>('/auth/register', async (request, reply) => {
  const { username, password } = request.body ?? {};
  if (!username || !password || username.length < 3 || password.length < 4) {
    return reply.code(400).send({ error: 'username mínimo 3 caracteres e password mínimo 4' });
  }
  if (users.has(username.toLowerCase())) return reply.code(409).send({ error: 'usuário já existe' });
  const user = { id: randomUUID(), username, password };
  users.set(username.toLowerCase(), user);
  equippedByUser.set(user.id, defaultLoadout());
  const token = await app.jwt.sign({ sub: user.id, username: user.username });
  return reply.code(201).send({ user: publicUser(user), token });
});

app.post<{ Body: { username?: string; password?: string } }>('/auth/login', async (request, reply) => {
  const { username, password } = request.body ?? {};
  const user = username ? users.get(username.toLowerCase()) : undefined;
  if (!user || user.password !== password) return reply.code(401).send({ error: 'credenciais inválidas' });
  if (!equippedByUser.has(user.id)) equippedByUser.set(user.id, defaultLoadout());
  const token = await app.jwt.sign({ sub: user.id, username: user.username });
  return { user: publicUser(user), token };
});

app.addHook('preHandler', async (request) => {
  if (request.url.startsWith('/auth/') || request.url === '/health' || request.url === '/versions' || request.url === '/cosmetics') return;
  await request.jwtVerify();
});

app.get('/profile', async (request) => {
  const auth = request.user as { sub: string };
  return { equipped: equippedByUser.get(auth.sub) ?? defaultLoadout() };
});

app.post<{ Body: { type?: CosmeticType; cosmeticId?: string } }>('/profile/equip', async (request, reply) => {
  const auth = request.user as { sub: string };
  const { type, cosmeticId } = request.body ?? {};
  const item = cosmetics.find((cosmetic) => cosmetic.id === cosmeticId && cosmetic.type === type);
  if (!item || !type || !cosmeticId) return reply.code(400).send({ error: 'cosmético inválido' });
  const current = equippedByUser.get(auth.sub) ?? defaultLoadout();
  const next = { ...current, [type]: item.id } as Equipped;
  equippedByUser.set(auth.sub, next);
  return { equipped: next, item };
});

app.post<{ Body: { maxPlayers?: number } }>('/rooms', async (request, reply) => {
  const auth = request.user as { sub: string; username: string };
  const maxPlayers = Math.min(Math.max(Number(request.body?.maxPlayers ?? 16), 2), 32);
  const room: Room = { id: randomUUID().slice(0, 8), hostId: auth.sub, maxPlayers, status: 'waiting', players: new Map() };
  room.players.set(auth.sub, { id: auth.sub, username: auth.username });
  rooms.set(room.id, room);
  return reply.code(201).send(roomInfo(room));
});

app.get('/rooms', async () => ({ rooms: [...rooms.values()].map(roomInfo) }));

app.post<{ Params: { id: string } }>('/rooms/:id/join', async (request, reply) => {
  const auth = request.user as { sub: string; username: string };
  const room = rooms.get(request.params.id);
  if (!room) return reply.code(404).send({ error: 'sala não encontrada' });
  if (room.status !== 'waiting') return reply.code(409).send({ error: 'partida já iniciada' });
  if (room.players.size >= room.maxPlayers) return reply.code(409).send({ error: 'sala cheia' });
  room.players.set(auth.sub, { id: auth.sub, username: auth.username });
  broadcast(room, { type: 'player_joined', player: publicUser({ id: auth.sub, username: auth.username }), room: roomInfo(room) });
  return roomInfo(room);
});

app.post<{ Params: { id: string } }>('/rooms/:id/start', async (request, reply) => {
  const auth = request.user as { sub: string };
  const room = rooms.get(request.params.id);
  if (!room) return reply.code(404).send({ error: 'sala não encontrada' });
  if (room.hostId !== auth.sub) return reply.code(403).send({ error: 'somente o host pode iniciar' });
  if (room.players.size < 2) return reply.code(400).send({ error: 'mínimo de 2 jogadores' });
  room.status = 'playing';
  broadcast(room, { type: 'match_started', room: roomInfo(room) });
  return roomInfo(room);
});

app.get<{ Params: { id: string } }>('/rooms/:id/ws', { websocket: true }, (socket, request) => {
  const room = rooms.get(request.params.id);
  if (!room) return socket.close(1008, 'sala não encontrada');
  socket.send(JSON.stringify({ type: 'room_state', room: roomInfo(room) }));
  socket.on('message', (raw) => {
    try {
      const message = JSON.parse(raw.toString()) as { type?: string; x?: number; y?: number; z?: number };
      if (message.type === 'player_input') {
        broadcast(room, { type: 'player_state', playerId: 'server-assigned', x: message.x ?? 0, y: message.y ?? 0, z: message.z ?? 0 });
      } else if (message.type === 'ping') {
        socket.send(JSON.stringify({ type: 'pong', at: Date.now() }));
      }
    } catch { socket.send(JSON.stringify({ type: 'error', error: 'mensagem JSON inválida' })); }
  });
});

function roomInfo(room: Room) {
  return { id: room.id, hostId: room.hostId, maxPlayers: room.maxPlayers, status: room.status, players: [...room.players.values()].map(({ id, username }) => ({ id, username })) };
}

function defaultLoadout(): Equipped {
  return { skin: 'skin-mint', footstep: 'footstep-pink', emote: 'emote-wave', animation: 'animation-bounce' };
}

app.listen({ port: PORT, host: '0.0.0.0' }).then(() => console.log(`Backend rodando em http://localhost:${PORT}`));
