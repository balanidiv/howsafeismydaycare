FROM node:22-alpine AS build
WORKDIR /app
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci
COPY server ./server
COPY grade.js google-profile.js google-profile.d.ts ./
WORKDIR /app/server
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/demo/index.html ./server/demo/index.html
COPY --from=build /app/server/migrations ./server/migrations
COPY grade.js google-profile.js google-profile.d.ts ./
WORKDIR /app/server
EXPOSE 3000
CMD ["node", "dist/web.js"]
