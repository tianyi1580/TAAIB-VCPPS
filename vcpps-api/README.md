# vcpps-api

## Local test (one command)

Run from repository root:

```bash
cd .\vcpps-api
npm install
npm test
```

This command:
- installs dependencies for `vcpps-api`
- runs integration tests with `jest`
- uses temporary in-memory MongoDB (`mongodb-memory-server`)
- does not require local MongoDB or Docker

## Local run (optional)

If you want to run API manually:

```bash
cd vcpps-api
npm install
set MONGO_URI=mongodb://localhost:27017/vcpps
set API_KEY=your-test-key
set PORT=5000
npm start
```

For PowerShell use:

```powershell
$env:MONGO_URI="mongodb://localhost:27017/vcpps"
$env:API_KEY="your-test-key"
$env:PORT="5000"
npm start
```

## Post-deploy smoke check (inside container)

```bash
docker logs vcpps-api --tail 100
docker exec -it vcpps-api sh -lc 'wget -S -O - http://127.0.0.1:5000/api-docs 2>&1 | head'
docker exec -it vcpps-api sh -lc 'wget -S -O - http://127.0.0.1:5000/users 2>&1 | head -n 20'
docker exec -it vcpps-api sh -lc 'wget -S -O - --header="X-API-Key: YOUR_API_KEY" http://127.0.0.1:5000/users 2>&1 | head -n 20'
```

Expected:
- `/api-docs` -> `301` then `200`
- `/users` without key -> `401`
- `/users` with key -> `200`
