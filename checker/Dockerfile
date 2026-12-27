FROM oven/bun:1-slim
WORKDIR /app

# Chromium checks every generated interactive before learners see it.
# Noto fonts ensure Indic script metrics match real devices.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    chromium \
    fonts-noto-core \
    fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

ENV CHROME_BIN=/usr/bin/chromium
ENV CHROME_NO_SANDBOX=1
ENV MAX_CONCURRENT_CHECKS=1
ENV PORT=4181

# Chromium closes at once when its user has no home folder.
RUN groupadd --system --gid 1001 checker && useradd --system --create-home --uid 1001 --gid checker appuser

COPY --chown=appuser:checker .claude/skills/forklore-interactive/frame.html ./.claude/skills/forklore-interactive/frame.html
COPY --chown=appuser:checker src/lib/interactive.ts ./src/lib/interactive.ts
COPY --chown=appuser:checker src/server/browser.ts ./src/server/browser.ts
COPY --chown=appuser:checker checker/server.ts ./checker/server.ts

USER appuser
EXPOSE 4181
CMD ["bun", "checker/server.ts"]
