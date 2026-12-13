# ---- build ----
FROM node:22-alpine AS build
WORKDIR /app
COPY server/package*.json server/
COPY web/package*.json web/
RUN npm --prefix server ci && npm --prefix web ci
COPY server server
COPY web web
RUN npm --prefix web run build && npm --prefix server run build && npm --prefix server prune --omit=dev

# ---- runtime ----
FROM node:22-alpine
ENV NODE_ENV=production PORT=4000
WORKDIR /app/server
COPY --from=build /app/server/node_modules node_modules
COPY --from=build /app/server/dist dist
COPY --from=build /app/server/migrations migrations
COPY --from=build /app/server/package.json .
COPY --from=build /app/web/dist /app/web/dist
RUN mkdir -p data && chown -R node:node /app
USER node
EXPOSE 4000
HEALTHCHECK CMD wget -qO- http://localhost:4000/api/health || exit 1
# Set SEED_ON_START=true to load demo data at startup (it only runs while the database has no users).
CMD ["sh", "-c", "if [ \"$SEED_ON_START\" = \"true\" ]; then node dist/seed.js; fi; exec node dist/main.js"]
