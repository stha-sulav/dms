FROM node:26.15.1-bookworm-slim AS node-distribution
FROM amazonlinux:2023
RUN --mount=type=bind,from=node-distribution,source=/usr/local,target=/node \
    dnf install -y libstdc++ libgcc libatomic ca-certificates zip unzip findutils gzip nginx openssl sed systemd tar util-linux \
    && dnf clean all \
    && install /node/bin/node /usr/local/bin/node \
    && mkdir -p /usr/local/lib/node_modules \
    && cp -a /node/lib/node_modules/npm /usr/local/lib/node_modules/ \
    && ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && . /etc/os-release \
    && test "$ID" = amzn && test "$VERSION_ID" = 2023 \
    && test "$(uname -m)" = x86_64 && test "$(node --version)" = v26.15.1 \
    && command -v setpriv
ENV NEXT_TELEMETRY_DISABLED=1 AWS_EC2_METADATA_DISABLED=true
