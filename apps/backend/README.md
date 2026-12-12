# TachiReel Backend

Express.js + TypeScript backend for TachiReel, replacing Convex with MariaDB, Socket.io for real-time, and local file storage.

## Architecture

```
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│   Expo App      │────▶│   Nginx         │────▶│   Express API   │
│   (Web/Native)  │     │   (SSL/Proxy)   │     │   (Node.js)     │
└─────────────────┘     └─────────────────┘     └────────┬────────┘
                                                         │
                    ┌─────────────────┐                  │
                    │   MariaDB       │◀─────────────────┘
                    │   (Database)    │
                    └─────────────────┘
                    ┌─────────────────┐
                    │   Local FS      │
                    │   (Uploads)     │
                    └─────────────────┘
```

## Tech Stack

- **Runtime**: Node.js 20+ (Express 4.18+)
- **Language**: TypeScript 5.4+
- **Database**: MariaDB 11.4 + Drizzle ORM
- **Real-time**: Socket.io 4.7+
- **Auth**: Clerk JWT validation (JWKS)
- **File Storage**: Local filesystem (nginx served)
- **Email**: Resend
- **Container**: Docker + Docker Compose
- **Reverse Proxy**: Nginx with Let's Encrypt SSL

## Project Structure

```
apps/backend/
├── src/
│   ├── index.ts              # Entry point
│   ├── config/               # Configuration
│   ├── db/                   # Database connection & migrations
│   ├── middleware/           # Auth, error handling
│   ├── routes/               # API routes
│   │   ├── auth.ts
│   │   ├── users.ts
│   │   ├── posts.ts
│   │   ├── comments.ts
│   │   ├── conversations.ts
│   │   ├── messages.ts
│   │   ├── notifications.ts
│   │   ├── media.ts
│   │   ├── search.ts
│   │   ├── reelyx.ts
│   │   ├── follows.ts
│   │   ├── blocks.ts
│   │   ├── calls.ts
│   │   ├── support.ts
│   │   └── admin.ts
│   ├── services/             # Business logic
│   │   └── storage.ts        # File storage
│   ├── socket/               # Socket.io handlers
│   ├── types.ts              # Extended Express types
│   └── utils/                # Utilities
├── dist/                     # Compiled output (gitignored)
├── uploads/                  # File uploads (gitignored)
├── Dockerfile
├── package.json
└── tsconfig.json
```

## Getting Started

### Prerequisites

- Node.js 20+
- pnpm 9+
- MariaDB 11.4+ (or Docker)

### Local Development

```bash
# Install dependencies
pnpm install

# Copy environment file
cp .env.example .env
# Edit .env with your values

# Start MariaDB (if using Docker)
docker run -d --name mariadb \
  -e MYSQL_ROOT_PASSWORD=1234 \
  -e MYSQL_DATABASE=tachireel \
  -e MYSQL_USER=tachireel \
  -e MYSQL_PASSWORD=tachireel_password \
  -p 3307:3306 \
  mariadb:11.4

# Run migrations
pnpm db:migrate

# Start development server
pnpm dev
```

### Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `DB_HOST` | MariaDB host | Yes |
| `DB_PORT` | MariaDB port (default 3307) | Yes |
| `DB_USER` | Database user | Yes |
| `DB_PASSWORD` | Database password | Yes |
| `DB_NAME` | Database name | Yes |
| `CLERK_PUBLISHABLE_KEY` | Clerk publishable key | Yes |
| `CLERK_SECRET_KEY` | Clerk secret key | Yes |
| `CLERK_ISSUER_URL` | Clerk issuer URL | Yes |
| `CLERK_JWKS_URL` | Clerk JWKS endpoint | Yes |
| `CLERK_AUTHORIZED_PARTIES` | Comma-separated allowed origins | Yes |
| `RESEND_API_KEY` | Resend API key | Yes |
| `EMAIL_FROM` | Sender email address | Yes |
| `APP_URL` | Backend URL | Yes |
| `WEB_URL` | Frontend URL | Yes |
| `CORS_ORIGIN` | Allowed CORS origins | Yes |
| `UPLOAD_DIR` | File upload directory | Yes |

## API Documentation

Base URL: `/api/v1`

### Authentication
All endpoints (except `/health` and `/auth/clerk-webhook`) require `Authorization: Bearer <clerk_jwt>`

### Key Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Health check |
| GET | `/auth/me` | Current user profile |
| PATCH | `/users/me` | Update profile |
| POST | `/users/me/avatar` | Upload avatar |
| GET | `/posts` | Feed (paginated) |
| POST | `/posts` | Create post |
| GET | `/reelyx/feed` | Reelyx feed |
| POST | `/reelyx` | Create Reelyx |
| GET | `/conversations` | List conversations |
| POST | `/conversations` | Create conversation |
| GET | `/conversations/:id/messages` | Get messages |
| POST | `/messages` | Send message |
| POST | `/media/upload-url` | Get upload URL |
| POST | `/media/upload/:id` | Upload file |
| GET | `/search` | Global search |
| GET | `/notifications` | List notifications |
| POST | `/calls` | Initiate call |
| GET | `/support/tickets` | List tickets |
| GET | `/admin/stats` | Admin dashboard |

### Real-time (Socket.io)

Connect to `/socket.io` with auth token in handshake:

```js
const socket = io('https://api.tachireel.app', {
  auth: { token: clerkJwt }
});
```

Events: `presence:online/offline`, `message:new`, `notification:new`, `call:incoming`, `typing:start/stop`, etc.

## Database

### Migrations

```bash
# Generate migration
pnpm db:generate

# Run migrations
pnpm db:migrate

# Push schema changes (dev)
pnpm db:push

# Open Drizzle Studio
pnpm db:studio
```

### Schema

Defined in `packages/shared/src/db.ts` - mirrors the original Convex schema.

## File Storage

- Files stored in `UPLOAD_DIR` (default: `/app/uploads`)
- Organized by bucket: `avatars/`, `posts/`, `support/`
- Served directly by Nginx at `/media/`
- Private media accessed via signed URLs (1 min expiry)

## Docker Deployment

```bash
# Build
docker compose build

# Start
docker compose up -d

# Logs
docker compose logs -f backend

# Migrations
docker compose exec backend pnpm --filter=backend db:migrate

# Stop
docker compose down
```

### Production

```bash
# On VPS
./deploy.sh
```

## Development Commands

```bash
pnpm dev          # Start with hot reload
pnpm build        # Compile TypeScript
pnpm start        # Run compiled JS
pnpm lint         # Run ESLint
pnpm typecheck    # TypeScript check
pnpm test         # Run tests
pnpm db:studio    # Open Drizzle Studio
```

## Monorepo Structure

```
tachireel/
├── apps/
│   ├── backend/          # This package
│   └── app/              # Expo app (existing)
├── packages/
│   └── shared/           # Shared types, API contracts, DB schema
├── docker-compose.yml    # Full stack orchestration
├── nginx/                # Nginx config
├── certbot/              # Let's Encrypt certs
└── pnpm-workspace.yaml
```

## Migration from Convex

Key differences:

| Convex | Express Backend |
|--------|-----------------|
| Reactive queries | REST + Socket.io |
| Built-in auth | Clerk JWT validation |
| File storage | Local FS + Nginx |
| Server functions | Express routes |
| Transactions | Manual (Drizzle) |
| Real-time | Socket.io rooms |

## License

Private - TachiReel Team