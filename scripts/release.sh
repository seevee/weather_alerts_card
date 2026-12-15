#!/usr/bin/env bash
set -euo pipefail

DRY_RUN=false
PRERELEASE=""
BUMP=""

# -------------------------
# Parse args
# -------------------------

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    --alpha | --beta | --rc)
      PRERELEASE="${1#--}"
      shift
      ;;
    major | minor | patch)
      BUMP="$1"
      shift
      ;;
    *)
      echo "Unknown argument: $1"
      exit 1
      ;;
  esac
done

CURRENT_BRANCH=$(git rev-parse --abbrev-ref HEAD)

echo "Release pipeline starting"
echo "Current branch: $CURRENT_BRANCH"
echo "Dry run: $DRY_RUN"
echo "Prerelease: ${PRERELEASE:-none}"

git fetch origin
git fetch --tags origin

# -------------------------
# Strict checks ONLY for real releases
# -------------------------

RESUMING=false

if [ "$DRY_RUN" = false ]; then
  BASE_REF="HEAD"

  if [[ "$CURRENT_BRANCH" =~ ^release/v(.+)$ ]]; then
    RESUMING=true
    RESUME_VERSION="${BASH_REMATCH[1]}"
    echo "Resuming release $RESUME_VERSION from existing branch"
  elif [ "$CURRENT_BRANCH" != "main" ]; then
    echo "Releases must be run from main (or a release/* branch for re-runs)"
    exit 1
  fi

  git fetch origin

  if [ "$RESUMING" = false ]; then
    if ! git diff --quiet; then
      echo "Working tree not clean"
      exit 1
    fi

    if ! git diff --quiet main origin/main; then
      echo "Local main not synced with origin/main"
      exit 1
    fi

    npm run lint
    npm run test
    npm run screenshot:hero
  fi

else
  BASE_REF="origin/main"
fi

# -------------------------
# Determine version
# -------------------------

if [ "$RESUMING" = true ]; then

  VERSION="$RESUME_VERSION"
  echo "Resuming version: $VERSION"

else

  if [ -z "$BUMP" ]; then
    # The conventionalcommits preset, not angular: angular has no "!" syntax,
    # so a "feat(scope)!:" subject did not parse as a feat at all and a
    # breaking change was recommended as a patch (#468 read as 3.13.1).
    BUMP=$(git log $(git describe --tags --abbrev=0 "$BASE_REF").."$BASE_REF" \
          --pretty=%s \
          | npx conventional-recommended-bump -p conventionalcommits \
          | grep -Eo 'major|minor|patch' \
          | head -n1)
  fi

  CURRENT=$(node -p "require('./package.json').version")

  LATEST_TAG=$(git describe --tags --abbrev=0 "$BASE_REF" 2>/dev/null || echo "")

  PROMOTE=false
  BASE_FROM_PRERELEASE=""

  if [[ "$LATEST_TAG" =~ ^v([0-9]+\.[0-9]+\.[0-9]+)-(alpha|beta|rc)\.[0-9]+$ ]]; then

    BASE_FROM_PRERELEASE="${BASH_REMATCH[1]}"

    COMMITS_AFTER=$(git rev-list "$LATEST_TAG"..$BASE_REF --count)

    if [ "$COMMITS_AFTER" -eq 0 ]; then
      PROMOTE=true
    fi

  fi

  # -------------------------
  # Compute version
  # -------------------------

  if [ "$PROMOTE" = true ]; then

    VERSION="$BASE_FROM_PRERELEASE"
    echo "Promoting prerelease $LATEST_TAG → v$VERSION"

  elif [ -n "$PRERELEASE" ]; then

    BASE=$(npx semver "$CURRENT" -i "$BUMP")

    EXISTING=$(git tag -l "v$BASE-$PRERELEASE.*" | wc -l | tr -d ' ')

    NEXT=$((EXISTING + 1))

    VERSION="$BASE-$PRERELEASE.$NEXT"

  else

    VERSION=$(npx semver "$CURRENT" -i "$BUMP")

  fi

  echo "Current version: $CURRENT"
  echo "Next version: $VERSION"

fi

# -------------------------
# Determine cliff flags
#
# Two surfaces want two different tag sets, so they get two flag sets:
#
#   Release notes describe what is new since the last tag of any kind, so a
#   prerelease needs prerelease tags visible or the notes restate the whole
#   cycle. A GA release ignores them to collapse its alphas into one section.
#
#   CHANGELOG.md is the permanent record and only ever lists GA releases, so
#   a prerelease must not touch it at all. Sharing one flag set meant an alpha
#   run regenerated the file over the full history WITH prerelease tags, which
#   rewrote every past GA section into its constituent alphas — 3.2.0 dropped
#   out of the file entirely — until the next GA release put it back.
# -------------------------

STABLE_TAGS=(--tag-pattern "^v[0-9]+\.[0-9]+\.[0-9]+$")

# A prerelease's notes must also not see a tag that is outside the history
# being released. An off-main patch (v3.13.1, cut from v3.13.0 while main was
# on the 4.0 alphas) leaves a tag newer than the last alpha, and git-cliff
# starts "unreleased" at the newest tag it knows: the 4.0.0-alpha.4 notes
# restated alpha.3, alpha.2 and alpha.1. Naming the reachable tags, plus the
# one being cut, keeps the range at the previous tag on this history.
#
# This goes on the prerelease notes and nowhere else. The GA notes and
# CHANGELOG.md keep STABLE_TAGS as they are (see above for what sharing a
# pattern between surfaces did).
reachable_tags() {
  local merged
  merged=$(git tag --merged "$1" | grep -E '^v[0-9]' | sed 's/\./\\./g' | paste -sd'|' -)
  echo "^(${merged:+$merged|}${2//./\\.})\$"
}

# The release surface asks GitHub who is contributing for the first time
# (cliff.toml [remote.github]). It works unauthenticated; gh's token lifts
# the rate limit.
export GITHUB_TOKEN="${GITHUB_TOKEN:-$(gh auth token)}"

IS_PRERELEASE=false
NOTES_FLAGS=()

if [[ "$VERSION" =~ -(alpha|beta|rc)\. ]]; then
  IS_PRERELEASE=true
  NOTES_FLAGS+=(--tag-pattern "$(reachable_tags "$BASE_REF" "v$VERSION")")
else
  NOTES_FLAGS+=("${STABLE_TAGS[@]}")
fi

# -------------------------
# Dry-run preview
# -------------------------

if [ "$DRY_RUN" = true ]; then

  echo ""
  echo "---- SIMULATED RELEASE FROM origin/main ----"

  CLIFF_SURFACE=release npx git-cliff \
    --config cliff.toml \
    --tag "v$VERSION" \
    "${NOTES_FLAGS[@]}" \
    --unreleased \
    --strip header \
    "$BASE_REF"

  echo ""
  echo "Next tag: v$VERSION"
  echo "Branch would be: release/v$VERSION"
  echo "Dry run complete"

  exit 0

fi

BRANCH="release/v$VERSION"

# -------------------------
# Create or switch to branch
# -------------------------

if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  echo "Branch $BRANCH already exists, switching to it"
  git checkout "$BRANCH"
else
  git checkout -b "$BRANCH"
fi

# -------------------------
# Update version
# -------------------------

if [ "$(node -p "require('./package.json').version")" != "$VERSION" ]; then
  npm version "$VERSION" --no-git-tag-version
else
  echo "Version already at $VERSION, skipping bump"
fi

# -------------------------
# Generate changelog
# -------------------------

# A prerelease contributes no section: its commits land in the GA section that
# eventually ships, so the file stays byte-identical to its last GA shape.
# git-cliff has no inverse of `--unreleased`, so regenerating without a --tag
# would emit the pending commits as a headless block above the newest release.
if [ "$IS_PRERELEASE" = true ]; then
  echo "Prerelease: leaving CHANGELOG.md at its last GA shape"
else
  npx git-cliff --config cliff.toml --tag "v$VERSION" "${STABLE_TAGS[@]}" --output CHANGELOG.md
fi

git add CHANGELOG.md package.json package-lock.json img/

if git diff --cached --quiet; then
  echo "Nothing to commit, skipping"
else
  git commit -m "chore: release v$VERSION"
fi

# -------------------------
# Push branch
# -------------------------

if git rev-parse --verify --quiet "refs/remotes/origin/$BRANCH" >/dev/null 2>&1 \
   && git diff --quiet "$BRANCH" "origin/$BRANCH"; then
  echo "Branch already pushed and up to date, skipping push"
else
  git push -u origin "$BRANCH"
fi

# -------------------------
# Create PR
# -------------------------

# The PR body doubles as the release notes: publish.sh ships it verbatim once
# it differs from this generation. Write the narrative above the list before
# merging. A re-run leaves an existing body alone for the same reason and
# prints the fresh generation instead.
NOTES=$(CLIFF_SURFACE=release npx git-cliff \
  --config cliff.toml \
  --tag "v$VERSION" \
  "${NOTES_FLAGS[@]}" \
  --unreleased \
  --strip header)

EXISTING_PR=$(gh pr list --head "$BRANCH" --base main --json number --jq '.[0].number // empty' 2>/dev/null || true)

if [ -n "$EXISTING_PR" ]; then
  echo "PR #$EXISTING_PR already exists, leaving its body alone. Fresh notes:"
  echo ""
  echo "$NOTES"
else
  gh pr create \
    --title "chore: release v$VERSION" \
    --body "$NOTES" \
    --base main \
    --head "$BRANCH"
fi

echo ""
echo "PR created for v$VERSION"
echo ""
echo "Write the release narrative into the PR body above the generated list."
echo "After merge run:"
echo "scripts/publish.sh $VERSION"
