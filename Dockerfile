FROM oven/bun:1

WORKDIR /app

# Copy package files and install exact dependencies from bun.lock
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy source code and build the Vite frontend into /app/dist
COPY . .
RUN bun run build

# Set production environment
ENV NODE_ENV=production

EXPOSE 3000

# Runs "NODE_ENV=production tsx server.ts" from package.json
CMD ["bun", "run", "start"]

