@echo off
rem Start Docker Desktop
start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"

rem Wait for Docker to start
timeout /t 30

rem Navigate to the directory containing docker-compose.yml
cd C:\Path\To\Your\Project

rem Start the Docker containers
docker-compose up -d
