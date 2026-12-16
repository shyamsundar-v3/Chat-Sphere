FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit
COPY server.js ./
COPY src ./src
USER node
CMD ["node","server.js"]
