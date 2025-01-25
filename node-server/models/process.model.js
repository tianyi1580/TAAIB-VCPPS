import mongoose, { Schema } from "mongoose";

const processSchema = new mongoose.Schema({
    name: String,
    skuType: String,
    productionTarget: Number,
    productionTime: String
}, {
    timestamps: true,
    versionKey: false
})

const Process = mongoose.model('Process', processSchema);

export default Process;
