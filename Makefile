.PHONY: ci lint typecheck test eval smoke dev deploy migrate-local migrate-remote root lab

# The merge gate. Every slice passes this before it lands.
ci: lint typecheck test

lint:
	npx biome lint src test eval scripts

typecheck:
	npx tsc --noEmit

test:
	npx vitest run

# The detector against planted fake groups. Fails under the bar in eval/README.org.
eval:
	npx tsx eval/run.ts

# One whole pass through a running app, then a cleanup of its rows in SMOKE_DB (unset: local for 127.0.0.1 and localhost, remote otherwise): BASE_URL=https://... SMOKE_DB=remote make smoke
smoke:
	npx tsx scripts/smoke.ts

# Draws the picture of the lab page again (src/ui/lab-picture.ts) from the made-up room of make eval.
lab:
	npx tsx scripts/lab-picture.ts

dev: migrate-local
	npx wrangler dev

migrate-local:
	npx wrangler d1 migrations apply thomas --local

migrate-remote:
	npx wrangler d1 migrations apply thomas --remote

deploy: ci
	npx wrangler deploy

# Approve a host. Trust starts at people the operator checked some other way: make root SLUG=ana-k7qm
root:
	@test -n "$(SLUG)" || (echo "usage: make root SLUG=<slug>" && exit 1)
	@echo "$(SLUG)" | grep -Eq "^[a-z0-9-]+$$" || (echo "a slug has only a-z, 0-9 and -" && exit 1)
	npx wrangler d1 execute thomas --remote --command "UPDATE people SET is_root = 1 WHERE slug = '$(SLUG)'"
