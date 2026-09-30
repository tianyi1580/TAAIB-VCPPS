# Automated Beverage Bottling Line — SM pack

## Import

1. Open the marked Industry Starter plant in PLC Logic  
2. **Import xlsx/json** →  
   `Smart_Manufacturing_Automated_Beverage_Bottling_Line_FILLED.xlsx`  
   (or `.json`)  
3. Commit / Save  

Do **not** overwrite the EMPTY xlsx — that is the catalog for AI.

## What is filled (contract)

- **SKUs:** SKU1 still water 500ml, SKU2 sparkling water 500ml (`total`, protocol `OPC-UA`)
- **Flow:** Process Start → Rotary Rinser → Linear Gravity Filler → High-Torque Capper → Process End (source-buffer)
- **Rules:** 12 (per machine complementary `gt`/`lt` → `true`/`false`)
- **BP:** proximity → linked to actuator; ultrasonic level → time-based sinusoidal; actuators linear
- **AMBP:** rinser/filler liquidFlow; filler/capper quality+energy; capper mttf

Regenerate: `node industry-templates/automated_bevarage_bottling_line/fill-beverage-empty.js`
