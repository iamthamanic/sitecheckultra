#!/bin/bash
cd "$(dirname "$0")"
echo "Starte Site Check Ultra auf http://localhost:3456 ..."
(sleep 1 && open "http://localhost:3456") &
npm start
