# Grain and Cereal — SM pack

## Explain (Create vCPPS)

Nic się „nie cofnęło” z draft-fixu. Create wcześniej wklejał cały AAS `metadata` → na dużym Grain Save padał BSON (~17 MB). Małe planty działały. Po Deploy zniknął cache i search po `userID` brał pusty stub → `simulationData empty`. Po poprawce Create przeszedł (Twój Grafana `READY` / `vcppsCount: 4`).

## Import

Użyj **SKU1-only** (pełne 10 SKU ~26 MB znowu zabije Commit):

1. Otwórz oznaczony Industry Starter Grain w PLC Logic  
2. **Import xlsx/json** →  
   `Smart_Manufacturing_Grain_and_Cereal_Manufacturing_2_FILLED_SKU1.xlsx`  
   (albo `.json`)  
3. Commit / Save  

Pełny pack (wszystkie SKU) też leży obok jako `*_FILLED.json` / `*_FILLED.xlsx` — tylko jeśli świadomie ominiesz limit Mongo.

## Co jest wypełnione (contract)

- Flow: Process Start → łańcuch source-buffer → Process End  
- Rules: na maszynę para `gt`/`lt` (sensor0 mid → actuator0 true/false)  
- BP: 1. sensor linked do 1. aktuatora; reszta random; aktuatory linear/constant  
- AMBP: MTTF + energy włączone lekko  

Regeneracja: `node industry-templates/grain_and_cereal/fill-grain-empty.js`
