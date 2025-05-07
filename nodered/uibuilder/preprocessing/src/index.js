const { createApp, ref, computed, onMounted } = Vue;

const app = createApp({
    setup() {
        const backgroundImage = ref('taaib_landing_page_image.png');
        const userId = ref('N/A');
        const companyId = ref('N/A');
        const simulationSMID = ref('N/A');
        const sessionTime = ref(0);
        const logo = ref(null);
        const vcppsList = ref([]);
        const searchQuery = ref('');

        const formattedSessionTime = computed(() => {
            const minutes = Math.floor(sessionTime.value / 60);
            const seconds = sessionTime.value % 60;
            return `${minutes}:${seconds.toString().padStart(2, '0')}`;
        });

        const filteredVcpps = computed(() => {
            return vcppsList.value.filter(vcpps =>
                vcpps.userFriendlyName.toLowerCase().includes(searchQuery.value.toLowerCase())
            );
        });

        onMounted(() => {
            setInterval(() => {
                sessionTime.value++;
            }, 1000);

            const urlParams = new URLSearchParams(window.location.search);
            userId.value = urlParams.get('userId') || urlParams.get('userid') || 'N/A';
            companyId.value = urlParams.get('companyId') || urlParams.get('companyid') || 'N/A';
            simulationSMID.value = urlParams.get('simulationSMID') || urlParams.get('simulationsmid') || 'N/A';

            uibuilder.send({ 
                topic: 'get-logo', 
                payload: { userId: userId.value, companyId: companyId.value, simulationSMID: simulationSMID.value } 
            });
            uibuilder.send({ 
                topic: 'get-past-vcpps', 
                payload: { userId: userId.value, companyId: companyId.value, simulationSMID: simulationSMID.value } 
            });
        });

        uibuilder.onChange('msg', (msg) => {
            if (msg.topic === 'logo-data') {
                logo.value = msg.payload.logo;
            } else if (msg.topic === 'past-vcpps') {
                console.log('Received vcpps list:', msg.payload);
                vcppsList.value = msg.payload;
            } else if (msg.topic === 'redirect-plc-logic') {
                window.location.href = msg.payload.url;
            } else if (msg.topic === 'vcpps-created') {
                uibuilder.send({ 
                    topic: 'get-past-vcpps', 
                    payload: { userId: userId.value, companyId: companyId.value, simulationSMID: simulationSMID.value } 
                });
            }
        });

        const uploadLogo = (event) => {
            const file = event.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (e) => {
                const logoData = e.target.result;
                uibuilder.send({
                    topic: 'upload-logo',
                    payload: { 
                        userId: userId.value, 
                        companyId: companyId.value, 
                        simulationSMID: simulationSMID.value, 
                        logo: logoData 
                    }
                });
            };
            reader.onerror = (e) => {
                console.error('Error reading logo file:', e);
            };
            reader.readAsDataURL(file);
        };

        const triggerLogoUpload = () => {
            document.getElementById('logo-upload').click();
        };

        const loadVcpps = (vcppsId) => {
            console.log('Loading vCPPS with ID:', vcppsId);
            uibuilder.send({
                topic: 'load-vcpps',
                payload: { 
                    userId: userId.value, 
                    companyId: companyId.value, 
                    simulationSMID: simulationSMID.value, 
                    vcppsId: vcppsId 
                }
            });
            console.log('Sent load request with payload:', {
                userId: userId.value, 
                companyId: companyId.value, 
                simulationSMID: simulationSMID.value, 
                vcppsId: vcppsId
            });
        };

        // const createNewVcpps = () => {
        //     uibuilder.send({
        //         topic: 'create-vcpps',
        //         payload: { 
        //             userId: userId.value, 
        //             companyId: companyId.value, 
        //             simulationSMID: simulationSMID.value 
        //         }
        //     });
        // };

        const createNewVcpps = () => {
            const userFriendlyName = prompt('Enter a user-friendly name for this vCPPS (max 50 characters):');
            if (!userFriendlyName || userFriendlyName.length > 50) {
                alert('User-friendly name must be 50 characters or less and cannot be empty.');
                return;
            }
            uibuilder.send({
                topic: 'create-vcpps',
                payload: { 
                    userId: userId.value, 
                    companyId: companyId.value, 
                    simulationSMID: simulationSMID.value,
                    userFriendlyName: userFriendlyName // Add user-friendly name to payload
                }
            });
        };
        

        return {
            backgroundImage,
            userId,
            companyId,
            simulationSMID,
            sessionTime,
            formattedSessionTime,
            logo,
            vcppsList,
            searchQuery,
            filteredVcpps,
            uploadLogo,
            triggerLogoUpload,
            loadVcpps,
            createNewVcpps
        };
    }
});

app.mount('#app');
