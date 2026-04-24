const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const axios = require('axios');

jest.mock('axios');

process.env.API_KEY = 'test-api-key';
const { app, Vcpps } = require('../server');

jest.setTimeout(60000);

describe('vcpps-api integration tests', () => {
    let mongoServer;

    beforeAll(async () => {
        mongoServer = await MongoMemoryServer.create();
        const mongoUri = mongoServer.getUri();
        await mongoose.connect(mongoUri);
    });

    afterAll(async () => {
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
        await mongoServer.stop();
    });

    beforeEach(async () => {
        await Vcpps.deleteMany({});
        jest.clearAllMocks();
    });

    test('returns 401 when API key is missing', async () => {
        const response = await request(app).get('/users');
        expect(response.status).toBe(401);
        expect(response.body.error).toMatch(/Unauthorized/);
    });

    test('PATCH /vcpps/:vcppsId returns 403 when status change requested while aiControl is disabled', async () => {
        const vcppsId = 'VCPPS-test-no-ai';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                aiControl: 'no',
                status: 'stopped',
            },
        });

        const response = await request(app)
            .patch(`/vcpps/${vcppsId}`)
            .set('X-API-Key', process.env.API_KEY)
            .send({ status: 'running' });

        expect(response.status).toBe(403);
        expect(response.body.error).toMatch(/status can only be changed/);
    });

    test('PATCH /vcpps/:vcppsId updates status when aiControl is enabled in same request', async () => {
        const vcppsId = 'VCPPS-test-enable-ai';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                aiControl: 'no',
                status: 'stopped',
            },
        });

        const response = await request(app)
            .patch(`/vcpps/${vcppsId}`)
            .set('X-API-Key', process.env.API_KEY)
            .send({
                aiControl: 'yes',
                status: 'running',
            });

        expect(response.status).toBe(200);
        expect(response.body.ok).toBe(true);
        expect(response.body.modified).toBe(1);

        const updatedDoc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        expect(updatedDoc.payload.aiControl).toBe('yes');
        expect(updatedDoc.payload.status).toBe('running');
    });

    test('PATCH /vcpps/:vcppsId returns 400 for invalid aiControl value', async () => {
        const vcppsId = 'VCPPS-invalid-ai';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                aiControl: 'no',
                status: 'stopped',
            },
        });

        const response = await request(app)
            .patch(`/vcpps/${vcppsId}`)
            .set('X-API-Key', process.env.API_KEY)
            .send({ aiControl: 'maybe' });

        expect(response.status).toBe(400);
        expect(response.body.error).toMatch(/aiControl must be/);
    });

    test('PATCH /vcpps/:vcppsId returns 400 when body has no supported fields', async () => {
        const vcppsId = 'VCPPS-empty-body';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                aiControl: 'yes',
                status: 'stopped',
            },
        });

        const response = await request(app)
            .patch(`/vcpps/${vcppsId}`)
            .set('X-API-Key', process.env.API_KEY)
            .send({});

        expect(response.status).toBe(400);
        expect(response.body.error).toMatch(/Provide at least one of/);
    });

    test('PATCH /vcpps/:vcppsId/plc-rules/:ruleId returns 403 when aiControl is disabled', async () => {
        const vcppsId = 'VCPPS-rules-ai-off';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                aiControl: 'no',
                plcLogic: [{ id: 'rule-1' }],
            },
        });

        const response = await request(app)
            .patch(`/vcpps/${vcppsId}/plc-rules/rule-1`)
            .set('X-API-Key', process.env.API_KEY)
            .send({ changes: { comment: 'should fail' } });

        expect(response.status).toBe(403);
        expect(response.body.error).toMatch(/AI control disabled/);
    });

    test('PATCH /vcpps/:vcppsId/plc-rules/:ruleId normalizes comparison ne -> neq', async () => {
        const vcppsId = 'VCPPS-rules-normalization';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                aiControl: 'yes',
                skuProduction: { SKU1: {} },
                data: {
                    plcs: ['PLC1'],
                    processAreas: [
                        {
                            id: 'P1',
                            name: 'P1',
                            machineries: [
                                {
                                    id: 'M1',
                                    name: 'M1',
                                    sensors: [{ id: 'S1', name: 'SEN1' }],
                                    actuators: [{ id: 'A1', name: 'ACT1' }],
                                },
                            ],
                        },
                    ],
                },
                plcLogic: [{ id: 'rule-1', conditions: [], actions: [] }],
            },
        });

        const response = await request(app)
            .patch(`/vcpps/${vcppsId}/plc-rules/rule-1`)
            .set('X-API-Key', process.env.API_KEY)
            .send({
                changes: {
                    conditions: [
                        {
                            processArea: 'P1',
                            machine: 'M1',
                            sensor: 'SEN1',
                            comparison: 'ne',
                            value: 10,
                            evaluationMode: 'real-time',
                        },
                    ],
                    actions: [
                        {
                            processArea: 'P1',
                            machine: 'M1',
                            actuator: 'ACT1',
                            command: 'true',
                            safetyInterlock: 'none',
                        },
                    ],
                },
            });

        expect(response.status).toBe(200);
        expect(response.body.ok).toBe(true);

        const updatedDoc = await Vcpps.findOne({ 'payload.vcppsId': vcppsId }).lean();
        expect(updatedDoc.payload.plcLogic[0].conditions[0].comparison).toBe('neq');
    });

    test('POST /vcpps/:vcppsId/documents/upload auto-selects SKU when BOM and one SKU exists', async () => {
        const vcppsId = 'VCPPS-doc-bom-single-sku';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                machinarySMID: Buffer.from('https://tiemaccorporation.com/ids/Submodel/Machinery_COMPANYX_SIMX').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
                skuProduction: { SKU1: {} },
                data: { processAreas: { SKU1: [] } },
            },
        });

        axios.put.mockResolvedValue({ data: {} });
        axios.post.mockResolvedValue({ data: {} });

        const response = await request(app)
            .post(`/vcpps/${vcppsId}/documents/upload`)
            .set('X-API-Key', process.env.API_KEY)
            .field('docType', 'BOM')
            .field('docTitle', 'Test BOM')
            .attach('file', Buffer.from('bom-bytes'), 'bom.pdf');

        expect(response.status).toBe(200);
        expect(response.body.ok).toBe(true);
        expect(response.body.skuId).toBe('SKU1');
    });

    test('POST /vcpps/:vcppsId/documents/upload returns availableSkuIds when BOM has multiple SKUs and no skuId', async () => {
        const vcppsId = 'VCPPS-doc-bom-multi-sku';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                machinarySMID: Buffer.from('https://tiemaccorporation.com/ids/Submodel/Machinery_COMPANYY_SIMY').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
                skuProduction: { SKU1: {}, SKU2: {} },
                data: { processAreas: { SKU1: [], SKU2: [] } },
            },
        });

        const response = await request(app)
            .post(`/vcpps/${vcppsId}/documents/upload`)
            .set('X-API-Key', process.env.API_KEY)
            .field('docType', 'BOM')
            .attach('file', Buffer.from('bom-bytes'), 'bom.pdf');

        expect(response.status).toBe(400);
        expect(response.body.error).toMatch(/multiple SKUs/);
        expect(response.body.availableSkuIds).toEqual(expect.arrayContaining(['SKU1', 'SKU2']));
    });

    test('POST /vcpps/:vcppsId/documents/upload supports target=process-area for non-BOM docs', async () => {
        const vcppsId = 'VCPPS-doc-process-area-target';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                machinarySMID: Buffer.from('https://tiemaccorporation.com/ids/Submodel/Machinery_COMPANYZ_SIMZ').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
                skuProduction: { SKU1: {} },
                data: { processAreas: { SKU1: [] } },
            },
        });

        axios.put.mockResolvedValue({ data: {} });
        axios.post.mockResolvedValue({ data: {} });

        const response = await request(app)
            .post(`/vcpps/${vcppsId}/documents/upload`)
            .set('X-API-Key', process.env.API_KEY)
            .field('docType', 'OperatingManual')
            .field('target', 'process-area')
            .attach('file', Buffer.from('manual-bytes'), 'manual.pdf');

        expect(response.status).toBe(200);
        expect(response.body.target).toBe('process-area');
    });

    test('POST /vcpps/:vcppsId/documents/upload succeeds for all docType enum values (handles ElementDoesNotExistException-404)', async () => {
        const vcppsId = 'VCPPS-doc-all-doctypes';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                machinarySMID: Buffer.from('https://tiemaccorporation.com/ids/Submodel/Machinery_COMPANYQ_SIMQ').toString('base64')
                    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
                skuProduction: { SKU1: {} },
                data: { processAreas: { SKU1: [] } },
            },
        });

        const docTypes = [
            'OperatingManual',
            'SafetyDataSheet',
            'Certifications',
            'Drawings',
            'SOP',
            'VendorManual',
            'Other',
            'MaintenanceDoc',
            'BOMSourceFile',
        ];

        for (const dt of docTypes) {
            jest.resetAllMocks();
            axios.get.mockResolvedValue({ status: 200, data: {} }); // ensureSubmodelExists() sees submodel exists

            // First PUT fails with 404; retry PUT fails with ElementDoesNotExistException-404; POST creates element.
            axios.put
                .mockRejectedValueOnce({
                    response: { status: 404, data: [{ correlationId: 'ElementDoesNotExistException-404', text: `Element with Id ${dt} does not exist` }] },
                })
                .mockRejectedValueOnce({
                    response: { status: 404, data: [{ correlationId: 'ElementDoesNotExistException-404', text: `Element with Id ${dt} does not exist` }] },
                })
                .mockResolvedValue({ data: {} }); // attachment PUT

            axios.post.mockResolvedValue({ data: {} }); // create element + meta POST

            const req = request(app)
                .post(`/vcpps/${vcppsId}/documents/upload`)
                .set('X-API-Key', process.env.API_KEY)
                .field('docType', dt)
                .field('docTitle', `Test ${dt}`)
                .attach('file', Buffer.from('%PDF-1.4\nfake'), 'test.pdf');

            if (dt === 'BOMSourceFile') {
                // skuId omitted: server should auto-select SKU1
                const res = await req;
                expect(res.status).toBe(200);
                expect(res.body.ok).toBe(true);
                expect(res.body.skuId).toBe('SKU1');
                expect(res.body.idShort).toBe('SourceFile');
            } else if (dt === 'MaintenanceDoc') {
                const res = await req;
                expect(res.status).toBe(200);
                expect(res.body.ok).toBe(true);
                expect(res.body.idShort).toBe('MaintenanceDoc');
            } else {
                const res = await req;
                expect(res.status).toBe(200);
                expect(res.body.ok).toBe(true);
                expect(res.body.idShort).toBe(dt);
            }
        }
    });

    test('GET /vcpps/:vcppsId/documents returns availableSkuIds and GET download supports bom-{skuId}', async () => {
        const vcppsId = 'VCPPS-doc-list-and-download';
        await Vcpps.create({
            topic: 'test-topic',
            payload: {
                vcppsId,
                machinarySMID: Buffer.from('https://tiemaccorporation.com/ids/Submodel/Machinery_COMPANYA_SIMA').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
                skuProduction: { SKU1: {}, SKU2: {} },
                data: { processAreas: { SKU1: [], SKU2: [] } },
            },
        });

        axios.get.mockImplementation((url) => {
            if (String(url).includes('/attachment')) {
                return Promise.resolve({
                    status: 200,
                    data: Buffer.from('%PDF-1.4\nfake'),
                    headers: { 'content-type': 'application/pdf' },
                });
            }
            return Promise.resolve({ data: { result: [] } });
        });
        const listResponse = await request(app)
            .get(`/vcpps/${vcppsId}/documents`)
            .set('X-API-Key', process.env.API_KEY);
        expect(listResponse.status).toBe(200);
        expect(listResponse.body.availableSkuIds).toEqual(expect.arrayContaining(['SKU1', 'SKU2']));

        const dlResponse = await request(app)
            .get(`/vcpps/${vcppsId}/documents/bom-SKU1/SourceFile/download`)
            .set('X-API-Key', process.env.API_KEY);
        expect(dlResponse.status).toBe(200);
        expect(dlResponse.headers['content-type']).toMatch(/application\/pdf/);
        expect(dlResponse.headers['content-disposition']).toMatch(/filename="SourceFile\.pdf"/);
    });
});
