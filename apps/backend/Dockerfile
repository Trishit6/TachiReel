# Multi-stage Dockerfile for TachiReel Backend
FROM node:20-alpine AS base

# Install dependencies only when needed
FROM base AS deps
RUN apk add --no-cache libc6-compat python3 make g++
WORKDIR /app

# Copy package files
COPY package.json pnpm-lock.yaml* ./
COPY apps/backend/package.json ./apps/backend/
COPY packages/shared/package.json ./packages/shared/

# Install pnpm
RUN npm install -g pnpm@9

# Install dependencies
RUN pnpm install --frozen-lockfile --prod=false

# Generate Prisma/Drizzle client (if needed)
# RUN pnpm --filter=backend db:generate

# Build stage
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Build backend
RUN npm install -g pnpm@9 && pnpm --filter=backend build

# Production stage
FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production

# Create non-root user
RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 backend

# Copy built files
COPY --from=builder --chown=backend:nodejs /app/apps/backend/dist ./dist
COPY --from=builder --chown=backend:nodejs /app/apps/backend/node_modules ./node_modules
COPY --from=builder --chown=backend:nodejs /app/apps/backend/package.json ./

# Create uploads directory
RUN mkdir -p /app/uploads && chown -R backend:nodejs /app/uploads

USER backend

EXPOSE 3000

ENV PORT=3000

CMD ["node", "dist/index.js"]