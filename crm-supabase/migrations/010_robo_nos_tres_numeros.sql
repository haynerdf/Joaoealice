-- Robô de atendimento nos 3 números (pedido do dono em 28/12/2026)
update public.whatsapp_instances set bot_enabled = true
 where api_instance_key in ('joaoalice-centro', 'joaoalice-taquaralto', 'joaoalice-outlet');
