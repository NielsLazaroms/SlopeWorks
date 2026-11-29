# SlopeWorks on the platform cluster: the three prerendered builds (.nl, .be, .eu) in one nginx
# image (no Node at runtime). nginx picks the build from the host name, so each domain keeps its
# own language, canonical URL, robots.txt, sitemap.xml and llms.txt (DEPLOY.md). See
# deploy/README.md.

# The owner-editable content the builds prerender: the repository's files by default. CI replaces
# this stage with what is published in MnWebManager (`--build-context content=<folder>`).
FROM scratch AS content
COPY public/mn-config.json5 /mn-config.json5
COPY public/assets/i18n/ /assets/i18n/

# Angular 22 needs Node ^22.22.3 || ^24.15.0.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# npm 11, the version that writes this lockfile (packageManager in package.json).
RUN npm install -g npm@11 && npm ci
COPY . .
COPY --from=content / ./public/
# The Firebase values come in as a secret (`--secret id=firebase,src=<.env file>`):
# scripts/firebase-config.mjs reads /app/.env, which exists only during this step.
RUN --mount=type=secret,id=firebase,target=/app/.env npm run build:all
# Pre-compress text files once; nginx's gzip_static serves the .gz as is.
RUN find dist -type f \
      \( -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.json' -o -name '*.json5' \
         -o -name '*.svg' -o -name '*.txt' -o -name '*.xml' \) \
      -size +256c -exec sh -c 'gzip -9 -c "$1" > "$1.gz"' _ {} \;

FROM nginx:1.29-alpine
# One worker: a small static site on a small VM; each worker costs memory.
RUN sed -i 's/^worker_processes .*/worker_processes 1;/' /etc/nginx/nginx.conf
COPY --from=build /app/dist/SlopeWorks/browser /usr/share/nginx/html/nl
COPY --from=build /app/dist/slopeworks-be/browser /usr/share/nginx/html/be
COPY --from=build /app/dist/slopeworks-eu/browser /usr/share/nginx/html/eu
# A template: the image's entrypoint fills in ${CONTENT_*} at start (envsubst) and writes
# /etc/nginx/conf.d/default.conf. nginx's own $variables are left alone.
COPY deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/nginx/headers.conf /etc/nginx/snippets/headers.conf
# Where the owner's published content comes from (MnWebManager). When it can't be reached, every
# request falls back to the copy baked into this image.
ENV CONTENT_HOST=content.mn-platform.tech \
    CONTENT_PATH=/sites/slopeworks \
    NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
EXPOSE 80
