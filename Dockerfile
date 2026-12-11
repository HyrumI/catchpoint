# CatchPoint: builds the React client, then runs the Express server, which
# serves both the API and the built client. Migrations run on every start
# (already-applied ones are skipped).
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev
ENV NODE_ENV=production PORT=3001
EXPOSE 3001
CMD ["sh", "-c", "node server/db/migrate.js && node server/index.js"]
