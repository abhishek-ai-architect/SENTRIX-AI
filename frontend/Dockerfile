# Multi-stage production Dockerfile for SENTRIX AI Frontend
FROM node:22-alpine AS builder

WORKDIR /app

# Install exactly what package-lock.json pins, so the image bundles the same dependency versions
# that were tested (a fresh resolve once pulled an older @tweenjs/tween.js that breaks the 3D camera).
COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps

COPY tsconfig.json tsconfig.node.json vite.config.ts index.html ./
COPY src/ src/
COPY public/ public/

RUN npm run build

# Stage 2: Production Nginx Server
FROM nginx:alpine AS runner


COPY --from=builder /app/dist /usr/share/nginx/html

# Custom SPA nginx configuration
RUN echo 'server { \
    listen 80; \
    server_name localhost; \
    location / { \
        root /usr/share/nginx/html; \
        index index.html; \
        try_files $uri $uri/ /index.html; \
    } \
    location /health { \
        return 200 "healthy\n"; \
    } \
}' > /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]

