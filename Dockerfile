FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4310
COPY package.json package-lock.json ./
# The source release runs TypeScript with tsx (installed as a production dependency).
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY scripts ./scripts
COPY migrations ./migrations
COPY ops ./ops
COPY packages/client/src ./packages/client/src
COPY openapi.json ./openapi.json
USER node
EXPOSE 4310
HEALTHCHECK --interval=30s --timeout=20s --start-period=20s --retries=3 CMD node --input-type=module -e "const r=await fetch('http://127.0.0.1:'+(process.env.PORT||'4310')+'/ready',{headers:process.env.SHOWCASE_GATEWAY_KEY?{'X-Dogfood-Key':process.env.SHOWCASE_GATEWAY_KEY}:{},signal:AbortSignal.timeout(17000)});process.exit(r.ok?0:1)"
CMD ["node", "--import", "tsx", "src/server.ts"]
