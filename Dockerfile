FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY web ./web
COPY PROMPT.md ./
# The volume copies this ownership the first time it is created.
RUN mkdir /data && chown node:node /data
ENV DATA_DIR=/data NODE_ENV=production
USER node
VOLUME /data
EXPOSE 8080 8081
HEALTHCHECK --interval=30s --timeout=4s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "src/main.js"]
