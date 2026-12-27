# Cyblime Cycling Club site (Node, no dependencies).
# The previous Django site's Dockerfile is kept as Dockerfile.django for rollback.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY site/ ./
# Starts as root only to hand the /data volume to "node"; server.mjs then
# switches to "node" before serving.
EXPOSE 8000
CMD ["node", "server.mjs"]
