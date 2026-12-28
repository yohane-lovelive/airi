# The release is a glibc build for x86-64, and Alpine has musl.
FROM debian:bookworm-slim AS release

ADD --checksum=sha256:536ce2c9130ad984146b5cc87dc073e5e08a3a456c22694e6a162f185af539fd \
  https://github.com/nyosegawa/irodori-cpu/releases/download/v0.2.1/irodori-cpu-0.2.1-linux-x64.tar.gz /release.tar.gz
RUN tar --extract --gzip --file=/release.tar.gz --directory=/usr/local/bin --strip-components=1 irodori-cpu-0.2.1-linux-x64/irodori-cpu

FROM debian:bookworm-slim

# irodori-cpu downloads its model with curl. The package lists stay out of the image.
RUN --mount=type=tmpfs,target=/var/lib/apt/lists \
    apt-get update && apt-get install --yes --no-install-recommends ca-certificates curl

COPY --from=release /usr/local/bin/irodori-cpu /usr/local/bin/irodori-cpu

RUN useradd --system --create-home airi && mkdir /models && chown airi /models
ENV SPEECH_MODEL_DIR=/models

USER airi
