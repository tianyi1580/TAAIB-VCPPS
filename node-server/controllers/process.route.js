import { Router } from "express";
import Process from "../models/process.model";

const createProcess = async (req, res) => {
    try {
        const newProcess = new Process(body)
        const createdProcess = await newProcess.save();
        return res.status(201).json({
            success: true,
            createdProcess
        })
    } catch (error) {
        return res.status(400).json({
            success: false,
            message: error.message
        })
    }

}

expor