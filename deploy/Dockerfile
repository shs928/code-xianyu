FROM node:24-alpine

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-fund --no-audit
COPY server/ ./server/
COPY dist/ ./dist/

ENV NODE_ENV=production
USER node
CMD ["node", "server/index.js"]
