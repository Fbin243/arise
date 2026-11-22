#!/usr/bin/env bash
set -euo pipefail

job="${1:?job name}"
input=$(cat)
auth=(-u "${JENKINS_USER}:${JENKINS_TOKEN}")
queue=$(jq -r '.facts["deploy.queue"] // ""' <<<"$input")
build=$(jq -r '.facts["deploy.build"] // ""' <<<"$input")

if [ -z "$queue" ] && [ -z "$build" ]; then
  branch=$(jq -r '.quest.branch // "main"' <<<"$input")
  location=$(curl -fsS -o /dev/null -D - -X POST "${auth[@]}" "${JENKINS_URL}/job/${job}/buildWithParameters?BRANCH=${branch}" | tr -d '\r' | awk 'tolower($1)=="location:" {print $2}')
  jq -nc --arg q "$location" '{outcome: "wait", detail: "deploy queued", facts: {"deploy.queue": $q}}'
  exit 0
fi

if [ -z "$build" ]; then
  url=$(curl -fsS "${auth[@]}" "${queue}api/json" | jq -r '.executable.url // ""')
  if [ -z "$url" ]; then
    jq -nc '{outcome: "wait", detail: "waiting for an executor"}'
    exit 0
  fi
  build="$url"
fi

info=$(curl -fsS "${auth[@]}" "${build}api/json")
result=$(jq -r '.result // ""' <<<"$info")
case "$result" in
  SUCCESS) jq -nc --arg b "$build" '{outcome: "success", detail: ("deployed " + $b), notify: ("Deploy finished: " + $b)}' ;;
  "") jq -nc --arg b "$build" '{outcome: "wait", detail: ("running " + $b), facts: {"deploy.build": $b}}' ;;
  *) jq -nc --arg b "$build" --arg r "$result" '{outcome: "fail", detail: ("deploy " + $r + ": " + $b)}' ;;
esac
