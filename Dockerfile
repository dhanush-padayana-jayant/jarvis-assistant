FROM node:22-slim
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
ENV NODE_ENV=production PORT=3000 DATA_DIR=/tmp/jarvis-data
EXPOSE 3000
USER node
CMD ["node", "server.js"]
