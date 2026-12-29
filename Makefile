PACKAGE := vkhash
COCKPIT_DIR ?= /usr/share/cockpit/$(PACKAGE)
USER_COCKPIT_DIR := $(HOME)/.local/share/cockpit/$(PACKAGE)

.PHONY: all install install-user uninstall clean build

all: build

build:
	npm install
	npm run build

install:
	@test -d dist || (echo "Run 'make build' first" && exit 1)
	install -d -m 0755 $(DESTDIR)$(COCKPIT_DIR)
	cp -r dist/* $(DESTDIR)$(COCKPIT_DIR)/

install-user:
	@test -d dist || (echo "Run 'make build' first" && exit 1)
	install -d -m 0755 $(USER_COCKPIT_DIR)
	cp -r dist/* $(USER_COCKPIT_DIR)/

uninstall:
	rm -rf $(DESTDIR)$(COCKPIT_DIR)
	rm -rf $(USER_COCKPIT_DIR)

clean:
	rm -rf dist node_modules
