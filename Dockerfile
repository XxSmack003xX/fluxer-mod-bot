# Made on the building machine, so building for ARM needs no emulation.
FROM --platform=$BUILDPLATFORM node:22-slim AS data
RUN mkdir /data

FROM node:22-slim
LABEL org.opencontainers.image.source=https://github.com/XxSmack003xX/fluxer-mod-bot
LABEL org.opencontainers.image.description="Message clearing and rules acceptance bot for self-hosted Fluxer servers"
WORKDIR /app
COPY package.json bot.js ./
# Copied with this owner so the volume belongs to the non-root "node" user.
COPY --from=data --chown=node:node /data /data
ENV DATA_DIR=/data NODE_ENV=production
USER node
CMD ["node", "bot.js"]
