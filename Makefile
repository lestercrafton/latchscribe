# Requires an existing Blood 0.0.21 toolchain. These targets never install it.
export BLOOD_TOOLCHAIN_AUTO := 0
export BLOOD_OFFLINE := 1
export PYTHONDONTWRITEBYTECODE := 1
PYTHON ?= python3

.PHONY: build test demo
build:
	cd policy && blood build --release -o ./policy

test: build
	cd policy && blood check && blood lint && blood test && blood test --release
	cd policy && blood test --engine vm -k 'property:' --seeds 256
	$(PYTHON) -m unittest discover -v
	$(PYTHON) latch.py replay example.json

demo: build
	$(PYTHON) latch.py demo
