# Party Game Backend Starter

Starter de backend para um jogo multiplayer próprio/autorizado. Ele não se conecta aos servidores oficiais de nenhum jogo nem implementa protocolos proprietários.

## O que já funciona

- `GET /health` para testar se o servidor está online.
- Registro e login com JWT.
- Lista de versões/protocolos controlados pelo seu próprio projeto.
- Criação, listagem e entrada em salas.
- Host iniciando partida.
- WebSocket para estado da sala, entrada de jogador e ping/pong.

> Os usuários ficam apenas em memória neste starter. Em produção, use PostgreSQL, hash de senha com Argon2/bcrypt, rate limiting e validação mais rígida.

## Instalação

Requer Node.js 20 ou superior.

```bash
npm install
cp .env.example .env
npm run dev
```

Teste em outro terminal:

```bash
curl http://localhost:3000/health
curl http://localhost:3000/versions
```

## Fluxo rápido

1. `POST /auth/register` com `{ "username": "ana", "password": "1234" }`.
2. Guarde o `token` retornado.
3. Crie sala: `POST /rooms` com header `Authorization: Bearer TOKEN`.
4. Outro jogador faz registro/login e usa `POST /rooms/ID/join`.
5. O host chama `POST /rooms/ID/start`.
6. Abra `ws://localhost:3000/rooms/ID/ws` para receber eventos.

## Exemplo de WebSocket no navegador

```js
const socket = new WebSocket('ws://localhost:3000/rooms/ID/ws');
socket.onmessage = event => console.log(JSON.parse(event.data));
socket.onopen = () => socket.send(JSON.stringify({ type: 'ping' }));
```

## Próximos passos

- trocar os mapas em memória por PostgreSQL e Redis;
- associar o WebSocket ao JWT;
- validar e aplicar movimento no servidor, em vez de confiar no cliente;
- adicionar matchmaking e reconexão;
- criar um cliente próprio de testes.
