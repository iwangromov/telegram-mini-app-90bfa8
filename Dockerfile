FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY . .

# Build frontend
RUN npm run build

ENV PORT=8080
EXPOSE 8080

# Cache static files with longer TTL to avoid WebView caching issues
RUN mkdir -p /app/public/_cache
RUN echo '<!DOCTYPE html><html><head><meta http-equiv="Cache-Control" content="max-age=3600, public"><title>Static Cache</title></head><body>Static Cache</body></html>' > /app/public/_cache/index.html

CMD ["node", "--experimental-strip-types", "server.mjs"]
