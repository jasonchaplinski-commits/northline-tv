FROM node:20-alpine
WORKDIR /northline
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server.js guide.js ./
COPY app ./app
ENV PORT=8880 NODE_ENV=production
EXPOSE 8880
USER node
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8880/health || exit 1
CMD ["node", "--max-old-space-size=384", "server.js"]
