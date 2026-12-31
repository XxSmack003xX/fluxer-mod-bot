FROM node:22-slim
LABEL org.opencontainers.image.source=https://github.com/XxSmack003xX/fluxer-mod-bot
LABEL org.opencontainers.image.description="Message clearing and rules acceptance bot for self-hosted Fluxer servers"
WORKDIR /app
COPY package.json bot.js start.sh ./
COPY src ./src
ENV DATA_DIR=/data NODE_ENV=production
# start.sh makes the data folder writable, then runs the bot as the non-root "node" user.
CMD ["sh", "/app/start.sh"]
