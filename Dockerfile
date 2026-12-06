FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --chown=node:node . .

ENV PORT=8080
EXPOSE 8080

USER node
CMD ["node", "--experimental-strip-types", "server.mjs"]
