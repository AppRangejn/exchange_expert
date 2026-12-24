FROM node:20-alpine AS base
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
# Next.js writes NEXT_PUBLIC_ values into the browser code during the build,
# a value given only at start has no effect
ARG NEXT_PUBLIC_WS_URL=ws://localhost:3001
ENV NEXT_PUBLIC_WS_URL=$NEXT_PUBLIC_WS_URL
RUN npm run build
EXPOSE 3000
CMD ["npm", "start"]
