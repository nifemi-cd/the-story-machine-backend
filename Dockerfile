FROM node:26-alpine AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build
# the build copies the email templates to dist (assets in nest-cli.json). fail
# here if it didn't, instead of deploying an image that can't start
RUN test -f dist/mail/templates/layout.html

FROM node:26-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=build /app/dist ./dist

USER node
EXPOSE 4563
CMD ["node", "dist/main.js"]