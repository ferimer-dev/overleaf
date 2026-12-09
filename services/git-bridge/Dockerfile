# Git bridge image for Overleaf Community Edition.
#
# Build from services/git-bridge:
#   docker build -t overleaf-git-bridge .
#
# Configuration is done with the GIT_BRIDGE_* environment variables listed in
# conf/envsubst_template.json.

# The a8m/envsubst binary supports default values, which the gnu envsubst
# (from gettext-base) does not.
FROM golang:1.25-alpine AS envsubst_builder
RUN go install github.com/a8m/envsubst/cmd/envsubst@latest

FROM maven:3-amazoncorretto-21-debian AS builder
WORKDIR /app
COPY pom.xml /app/pom.xml
RUN mvn -B --no-transfer-progress dependency:go-offline || true
COPY . /app
RUN mvn -B --no-transfer-progress package -DskipTests \
 && find /app/target \
      -name 'writelatex-git-bridge*jar-with-dependencies.jar' \
      -exec mv {} /git-bridge.jar \;

FROM amazoncorretto:21-alpine

RUN apk add --update --no-cache bash git sqlite procps util-linux setpriv \
 && adduser -D node

COPY --from=builder /git-bridge.jar /git-bridge.jar
COPY --from=envsubst_builder /go/bin/envsubst /opt/envsubst

COPY conf/envsubst_template.json /envsubst_template.json
COPY start.sh /start.sh
COPY server-pro-start.sh /server-pro-start.sh
RUN chmod +x /opt/envsubst /start.sh /server-pro-start.sh \
 && mkdir /conf && chown node:node /conf

ENV GIT_BRIDGE_ROOT_DIR=/data/git-bridge

EXPOSE 8000

# Runs as root only to create/chown the data directory, then drops to "node".
CMD ["/server-pro-start.sh"]
