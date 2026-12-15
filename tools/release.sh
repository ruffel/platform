#!/usr/bin/env bash
# Cuts a release: a commit that carries the built files, tagged v<version>.
#
# The tag points at a commit that is not on main. It is main's commit plus
# `dist/` and the version, so an app that pins the tag gets built files and
# runs no build of ours. Nothing is pushed here; the release workflow pushes
# the tag.
set -euo pipefail

version="${1:-}"
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "usage: tools/release.sh <version>, like 0.1.0" >&2
  exit 2
fi
tag="v$version"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "release: the working tree is not clean" >&2
  exit 1
fi
if git rev-parse --quiet --verify "refs/tags/$tag" >/dev/null; then
  echo "release: $tag already exists" >&2
  exit 1
fi

source_commit="$(git rev-parse HEAD)"

rm -rf dist
pnpm run build
npm pkg set "version=$version"

git checkout --quiet --detach
git add --force dist
git add package.json
git commit --quiet --message "release: $tag" --message "Built from $source_commit."
git tag "$tag"

echo "release: tagged $tag at $(git rev-parse --short HEAD), built from ${source_commit:0:7}"
