# Build context: repository root. No database credentials are required.
FROM node:24.21.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libxml2-utils && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY services/klasse-native/package.json services/klasse-native/package-lock.json ./
RUN npm ci --omit=dev
COPY services/klasse-native/server.ts services/klasse-native/main.ts ./services/klasse-native/
COPY apps/web/src/lib/crm/school-intake-image-native.ts ./apps/web/src/lib/crm/
COPY apps/web/src/lib/fiscal/saftXsdValidator-native.ts apps/web/src/lib/fiscal/saftXsdValidator-types.ts ./apps/web/src/lib/fiscal/
COPY apps/web/src/lib/fiscal/xsd/SAF-T-AO1.01_01.xsd ./apps/web/src/lib/fiscal/xsd/
COPY apps/web/src/lib/runtime/native-processor-client.ts ./apps/web/src/lib/runtime/
COPY apps/web/src/lib/pedagogico/pauta-geral-types.ts apps/web/src/lib/pedagogico/pauta-anual-types.ts ./apps/web/src/lib/pedagogico/
COPY apps/web/src/templates/pdf/ministerio/PautaGeralV1.tsx apps/web/src/templates/pdf/ministerio/PautaAnualV1.tsx ./apps/web/src/templates/pdf/ministerio/
COPY services/klasse-native/tsconfig.json ./tsconfig.json
ENV NODE_ENV=production
ENV PORT=8080
USER node
EXPOSE 8080
CMD ["node","--import","tsx","services/klasse-native/main.ts"]
