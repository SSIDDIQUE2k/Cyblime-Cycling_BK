FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY site/ ./
EXPOSE 8000
CMD ["node", "server.mjs"]
