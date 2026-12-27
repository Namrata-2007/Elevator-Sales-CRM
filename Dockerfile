FROM oven/bun:1

WORKDIR /app

# Copy package files and install updated dependencies (including mongoose)
COPY package.json bun.lock* ./
RUN bun install

# Copy source code and build the Vite frontend into /app/dist
COPY . .
RUN bun run build

# Set production environment
ENV NODE_ENV=production

EXPOSE 3000

# Start the production server
CMD ["bun", "run", "start"]
